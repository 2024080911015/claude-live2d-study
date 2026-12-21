import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { assertSafeUrl } from "./safeFetch";

/**
 * Stateless relay Durable Object pinned to the United States via jurisdiction("us").
 *
 * Why: the main Worker runs at the Cloudflare edge closest to the visitor. Visitors in
 * mainland China are usually served by the Hong Kong (HKG) PoP, and OpenAI rejects requests
 * coming from Hong Kong with HTTP 403 unsupported_country_region_territory. A Durable Object
 * created inside the "us" jurisdiction always runs (and makes its outbound fetch) in a US
 * data center, no matter which edge PoP received the visitor's request.
 */
export class LlmRelay extends DurableObject<Env> {
  private coloCache: { colo: string; loc: string; at: number } | null = null;

  /** Where does this Durable Object itself egress from? (Cloudflare trace of an outbound fetch.) */
  private async egress(): Promise<{ colo: string; loc: string }> {
    if (this.coloCache && Date.now() - this.coloCache.at < 10 * 60_000) return this.coloCache;
    try {
      const res = await fetch("https://www.cloudflare.com/cdn-cgi/trace");
      const text = await res.text();
      const colo = /^colo=(.+)$/m.exec(text)?.[1]?.trim() ?? "";
      const loc = /^loc=(.+)$/m.exec(text)?.[1]?.trim() ?? "";
      this.coloCache = { colo, loc, at: Date.now() };
    } catch {
      this.coloCache = { colo: "", loc: "", at: Date.now() - 9 * 60_000 };
    }
    return this.coloCache;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const jurisdiction = this.ctx.id.jurisdiction ?? "";

    if (url.pathname === "/where") {
      const { colo, loc } = await this.egress();
      return Response.json({ colo, loc, jurisdiction });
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

    const headers = new Headers();
    for (const name of ["content-type", "authorization", "accept"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    const body = await request.arrayBuffer();
    const upstream = await fetch(safe.toString(), {
      method: "POST",
      headers,
      body,
      redirect: "manual",
    });
    const bytes = await upstream.arrayBuffer();
    const { colo } = await this.egress();
    const out = new Headers({
      "content-type": upstream.headers.get("content-type") || "application/json",
      "x-relay-colo": colo,
      "x-relay-jurisdiction": jurisdiction,
    });
    return new Response(bytes, { status: upstream.status, headers: out });
  }
}
