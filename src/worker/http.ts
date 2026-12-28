export function json(data: unknown, init?: { status?: number; cookie?: string; headers?: HeadersInit }): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
  });
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }
  if (init?.cookie) {
    headers.append("set-cookie", init.cookie);
  }
  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    headers,
  });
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

/** Drop any client-supplied model credentials so they can never reach upstream. */
export function stripClientSecrets(body: Record<string, unknown> | null): Record<string, unknown> {
  if (!body) return {};
  const next = { ...body };
  for (const key of ["apiKey", "api_key", "baseUrl", "base_url", "model", "endpoint", "openaiKey", "OPENAI_API_KEY"]) {
    delete next[key];
  }
  return next;
}
