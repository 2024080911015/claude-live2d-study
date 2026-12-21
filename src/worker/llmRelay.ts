import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { assertSafeUrl } from "./safeFetch";

export type RelayDiag = Record<string, string | number | boolean>;

type PendingJob = {
  target: string;
  headers: Record<string, string>;
  body: string;
  edge: string;
  country: string;
};

type JobResult = {
  status: number;
  contentType: string;
  body: string; // base64
  colo: string;
  code: string;
};

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function b64decode(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Relay Durable Object pinned to the United States via jurisdiction("us").
 *
 * Two forwarding modes:
 *  - /forward: fetch OpenAI directly inside the DO request handler (still tied to the
 *    eyeball request that invoked the Worker).
 *  - /job + alarm: the DO alarm handler performs the OpenAI fetch outside any eyeball
 *    request, so Cloudflare-to-Cloudflare context cannot carry the visitor's country.
 *
 * Keeps a short ring of non-secret diagnostics.
 */
export class LlmRelay extends DurableObject<Env> {
  private coloCache: { colo: string; at: number } | null = null;

  private async egress(): Promise<string> {
    if (this.coloCache && Date.now() - this.coloCache.at < 10 * 60_000) return this.coloCache.colo;
    try {
      const res = await fetch("https://www.cloudflare.com/cdn-cgi/trace");
      const text = await res.text();
      const colo = /^colo=(.+)$/m.exec(text)?.[1]?.trim() ?? "";
      this.coloCache = { colo, at: Date.now() };
    } catch {
      this.coloCache = { colo: "", at: Date.now() - 9 * 60_000 };
    }
    return this.coloCache.colo;
  }

  private async record(entry: RelayDiag): Promise<void> {
    try {
      const list = ((await this.ctx.storage.get<RelayDiag[]>("diag")) ?? []).slice(-39);
      list.push({ at: new Date().toISOString(), ...entry });
      await this.ctx.storage.put("diag", list);
    } catch {
      // diagnostics must never break chat
    }
  }

  private async upstream(target: string, headers: Record<string, string>, body: ArrayBuffer | string) {
    const h = new Headers(headers);
    const response = await fetch(target, { method: "POST", headers: h, body, redirect: "manual" });
    const bytes = new Uint8Array(await response.arrayBuffer());
    let code = "";
    if (!response.ok) {
      try {
        const err = (JSON.parse(new TextDecoder().decode(bytes)) as { error?: { code?: unknown; type?: unknown } }).error;
        code = String((typeof err?.code === "string" && err.code) || (typeof err?.type === "string" && err.type) || "");
      } catch {
        code = "";
      }
    }
    return {
      status: response.status,
      contentType: response.headers.get("content-type") || "application/json",
      bytes,
      code: code.slice(0, 60),
      server: response.headers.get("server") ?? "",
    };
  }

  async alarm(): Promise<void> {
    const jobs = await this.ctx.storage.list<PendingJob>({ prefix: "job:" });
    for (const [key, job] of jobs) {
      const id = key.slice(4);
      let result: JobResult;
      try {
        const safe = assertSafeUrl(job.target);
        const up = await this.upstream(safe.toString(), job.headers, job.body);
        const colo = await this.egress();
        result = { status: up.status, contentType: up.contentType, body: b64encode(up.bytes), colo, code: up.code };
        await this.record({ via: "alarm", colo, status: up.status, code: up.code, edge: job.edge, country: job.country });
      } catch (error) {
        result = {
          status: 599,
          contentType: "text/plain",
          body: b64encode(new TextEncoder().encode(error instanceof Error ? error.message : "alarm fetch failed")),
          colo: "",
          code: "alarm_error",
        };
        await this.record({ via: "alarm", status: 599, code: "alarm_error", edge: job.edge, country: job.country });
      }
      await this.ctx.storage.put(`res:${id}`, result);
      await this.ctx.storage.delete(key);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const jurisdiction = this.ctx.id.jurisdiction ?? "";

    if (url.pathname === "/where") {
      return Response.json({ colo: await this.egress(), loc: "", jurisdiction });
    }

    if (url.pathname === "/diag") {
      const list = (await this.ctx.storage.get<RelayDiag[]>("diag")) ?? [];
      return Response.json({ colo: await this.egress(), jurisdiction, recent: list.slice(-25) });
    }

    if (url.pathname === "/record" && request.method === "POST") {
      const entry = (await request.json().catch(() => null)) as RelayDiag | null;
      if (entry) await this.record(entry);
      return new Response("ok");
    }

    // Queue a job for the alarm handler and wait for its result.
    if (url.pathname === "/job" && request.method === "POST") {
      const target = request.headers.get("x-relay-target") ?? "";
      try {
        assertSafeUrl(target);
      } catch {
        return new Response("bad target", { status: 400, headers: { "x-relay-error": "1" } });
      }
      const headers: Record<string, string> = {};
      for (const name of ["content-type", "authorization", "accept"]) {
        const value = request.headers.get(name);
        if (value) headers[name] = value;
      }
      const id = crypto.randomUUID();
      const job: PendingJob = {
        target,
        headers,
        body: await request.text(),
        edge: request.headers.get("x-relay-edge") ?? "",
        country: request.headers.get("x-relay-country") ?? "",
      };
      await this.ctx.storage.put(`job:${id}`, job);
      await this.ctx.storage.setAlarm(Date.now() + 1);
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        const res = await this.ctx.storage.get<JobResult>(`res:${id}`);
        if (res) {
          await this.ctx.storage.delete(`res:${id}`);
          return new Response(b64decode(res.body), {
            status: res.status,
            headers: {
              "content-type": res.contentType,
              "x-relay-colo": res.colo || "unknown",
              "x-relay-via": "alarm",
              "x-relay-jurisdiction": jurisdiction,
            },
          });
        }
        await scheduler.wait(150);
      }
      await this.ctx.storage.delete(`job:${id}`);
      return new Response("alarm timeout", { status: 504, headers: { "x-relay-error": "1" } });
    }

    if (url.pathname !== "/forward" || request.method !== "POST") {
      return new Response("Not Found", { status: 404 });
    }

    const target = request.headers.get("x-relay-target") ?? "";
    let safe: URL;
    try {
      safe = assertSafeUrl(target);
    } catch (error) {
      return new Response(error instanceof Error ? error.message : "bad target", {
        status: 400,
        headers: { "x-relay-error": "1" },
      });
    }
    const headers: Record<string, string> = {};
    for (const name of ["content-type", "authorization", "accept"]) {
      const value = request.headers.get(name);
      if (value) headers[name] = value;
    }
    const up = await this.upstream(safe.toString(), headers, await request.arrayBuffer());
    const colo = await this.egress();
    await this.record({
      via: "relay",
      colo,
      status: up.status,
      code: up.code,
      edge: request.headers.get("x-relay-edge") ?? "",
      country: request.headers.get("x-relay-country") ?? "",
    });
    return new Response(up.bytes, {
      status: up.status,
      headers: {
        "content-type": up.contentType,
        "x-relay-colo": colo || "unknown",
        "x-relay-via": "relay",
        "x-relay-jurisdiction": jurisdiction,
      },
    });
  }
}
