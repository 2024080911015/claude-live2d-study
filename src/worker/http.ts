export function json(data: unknown, init?: { status?: number; cookie?: string }): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
  });
  if (init?.cookie) {
    headers.append("set-cookie", init.cookie);
  }
  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    headers,
  });
}

export function rejectCrossSite(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return json({ error: "请求来源不被允许" }, { status: 403 });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    const reqOrigin = new URL(request.url).origin;
    if (origin === "null" || origin !== reqOrigin) {
      return json({ error: "请求来源不被允许" }, { status: 403 });
    }
  }
  return null;
}

const buckets = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

export function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}
