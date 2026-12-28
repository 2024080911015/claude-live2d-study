import type { Env } from "./env";

const DEFAULT_ORIGINS = [
  "https://www.bilibili.com",
  "https://m.bilibili.com",
  "https://claude.ourforever.org",
];

const ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOW_HEADERS = "Content-Type, Authorization, X-Toy-Identity-Token";

function parseExtraOrigins(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isLocalDevOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function isBilibiliOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    return host === "bilibili.com" || host.endsWith(".bilibili.com");
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin: string, env: Env, requestUrl: string): boolean {
  if (!origin || origin === "null") return false;
  if (origin === new URL(requestUrl).origin) return true;
  if (DEFAULT_ORIGINS.includes(origin)) return true;
  if (isBilibiliOrigin(origin)) return true;
  if (isLocalDevOrigin(origin)) return true;
  return parseExtraOrigins(env.ALLOWED_ORIGINS).includes(origin);
}

export function corsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers();
  const origin = request.headers.get("origin") ?? "";
  headers.set("vary", "Origin");
  if (origin && isAllowedOrigin(origin, env, request.url)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-methods", ALLOW_METHODS);
    headers.set("access-control-allow-headers", ALLOW_HEADERS);
    headers.set("access-control-max-age", "86400");
  }
  return headers;
}

export function applyCors(response: Response, request: Request, env: Env): Response {
  const headers = new Headers(response.headers);
  const extra = corsHeaders(request, env);
  extra.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function preflightResponse(request: Request, env: Env): Response {
  const origin = request.headers.get("origin") ?? "";
  if (origin && !isAllowedOrigin(origin, env, request.url)) {
    return new Response(null, { status: 403, headers: { vary: "Origin" } });
  }
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

export function rejectDisallowedOrigin(request: Request, env: Env): Response | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  if (isAllowedOrigin(origin, env, request.url)) return null;
  return new Response(JSON.stringify({ error: "请求来源不被允许", code: "ORIGIN_DENIED" }), {
    status: 403,
    headers: { "content-type": "application/json; charset=utf-8", vary: "Origin" },
  });
}

export function originHost(request: Request): string {
  return hostnameOf(request.headers.get("origin") ?? "");
}
