import type { Env } from "./env";
import { resolveOwner } from "./owner";
import { originHost } from "./cors";

export type PlayerIdentity = {
  playerId: string;
  cookie?: string;
  via: "toy" | "dev" | "site";
};

type JwtHeader = { alg?: string; kid?: string; typ?: string };
type JwtPayload = {
  sub?: string;
  uid?: string | number;
  mid?: string | number;
  toyOpenId?: string;
  exp?: number;
  nbf?: number;
  iss?: string;
  aud?: string | string[];
};

type Jwk = JsonWebKey & { kid?: string; alg?: string; use?: string };

const jwksCache = new Map<string, { keys: Jwk[]; expires: number }>();
const JWKS_TTL_MS = 10 * 60_000;

function b64urlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson<T>(part: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(part))) as T;
  } catch {
    return null;
  }
}

export function readIdentityToken(request: Request): string {
  const header = request.headers.get("x-toy-identity-token")?.trim() ?? "";
  if (header) return header;
  const auth = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  return match?.[1]?.trim() ?? "";
}

function claimId(payload: JwtPayload): string {
  const raw = payload.sub ?? payload.toyOpenId ?? payload.uid ?? payload.mid;
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (typeof raw === "string" && raw.trim()) return raw.trim().slice(0, 128);
  return "";
}

function audienceOk(payload: JwtPayload, expected: string | undefined): boolean {
  if (!expected?.trim()) return true;
  const aud = payload.aud;
  if (typeof aud === "string") return aud === expected;
  if (Array.isArray(aud)) return aud.includes(expected);
  return false;
}

function timeOk(payload: JwtPayload, nowSec: number): boolean {
  if (typeof payload.exp === "number" && payload.exp <= nowSec) return false;
  if (typeof payload.nbf === "number" && payload.nbf > nowSec + 30) return false;
  return true;
}

async function loadJwks(url: string): Promise<Jwk[]> {
  const cached = jwksCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.keys;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("jwks");
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(url, { keys, expires: Date.now() + JWKS_TTL_MS });
  return keys;
}

async function verifyWithJwk(token: string, jwk: Jwk, alg: string): Promise<boolean> {
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  if (!headerPart || !payloadPart || !signaturePart) return false;
  const data = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = b64urlToBytes(signaturePart);
  if (alg === "RS256") {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, data);
  }
  if (alg === "ES256") {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, data);
  }
  return false;
}

async function verifyJwt(token: string, env: Env): Promise<JwtPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = decodeJson<JwtHeader>(parts[0]);
  const payload = decodeJson<JwtPayload>(parts[1]);
  if (!header?.alg || !payload) return null;
  if (header.alg === "none") return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!timeOk(payload, nowSec)) return null;
  if (env.BILI_TOY_ISSUER?.trim() && payload.iss !== env.BILI_TOY_ISSUER.trim()) return null;
  if (!audienceOk(payload, env.BILI_TOY_AUDIENCE)) return null;

  const jwksUrl = env.BILI_TOY_JWKS_URL?.trim();
  if (jwksUrl) {
    const keys = await loadJwks(jwksUrl);
    const candidates = header.kid ? keys.filter((key) => key.kid === header.kid) : keys;
    for (const key of candidates.length ? candidates : keys) {
      try {
        if (await verifyWithJwk(token, key, header.alg)) return payload;
      } catch {
        // try next key
      }
    }
    return null;
  }
  return null;
}

async function verifyRemote(token: string, env: Env): Promise<JwtPayload | null> {
  const url = env.BILI_TOY_VERIFY_URL?.trim();
  if (!url) return null;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as Record<string, unknown>;
  const nested = (body.data && typeof body.data === "object" ? body.data : body) as Record<string, unknown>;
  const valid = nested.valid === true || nested.ok === true || nested.active === true || body.code === 0;
  if (!valid && nested.sub == null && nested.uid == null) return null;
  const payload: JwtPayload = {
    sub: typeof nested.sub === "string" ? nested.sub : undefined,
    uid: (nested.uid as string | number | undefined) ?? (nested.mid as string | number | undefined),
    toyOpenId: typeof nested.toyOpenId === "string" ? nested.toyOpenId : undefined,
    exp: typeof nested.exp === "number" ? nested.exp : undefined,
    iss: typeof nested.iss === "string" ? nested.iss : undefined,
    aud: nested.aud as string | string[] | undefined,
  };
  if (typeof payload.exp === "number" && payload.exp <= Math.floor(Date.now() / 1000)) return null;
  if (env.BILI_TOY_ISSUER?.trim() && payload.iss && payload.iss !== env.BILI_TOY_ISSUER.trim()) return null;
  if (!audienceOk(payload, env.BILI_TOY_AUDIENCE) && payload.aud) return null;
  return claimId(payload) ? payload : null;
}

function isBilibiliRequest(request: Request): boolean {
  const host = originHost(request);
  return host === "bilibili.com" || host.endsWith(".bilibili.com");
}

function isLocalRequest(request: Request): boolean {
  const host = new URL(request.url).hostname;
  const origin = originHost(request);
  return host === "localhost" || host === "127.0.0.1" || origin === "localhost" || origin === "127.0.0.1";
}

export function allowDevBypass(env: Env, request: Request): boolean {
  if (env.ALLOW_DEV_BYPASS !== "true") return false;
  return isLocalRequest(request);
}

export async function resolvePlayer(request: Request, env: Env): Promise<PlayerIdentity | { error: string; status: number }> {
  const token = readIdentityToken(request);
  if (token) {
    try {
      const payload = (await verifyJwt(token, env)) ?? (await verifyRemote(token, env));
      const id = payload ? claimId(payload) : "";
      if (!id) return { error: "身份校验失败", status: 401 };
      return { playerId: `bili:${id}`, via: "toy" };
    } catch {
      return { error: "身份校验失败", status: 401 };
    }
  }

  if (isBilibiliRequest(request)) {
    if (allowDevBypass(env, request)) {
      const { owner, cookie } = resolveOwner(request);
      return { playerId: owner, cookie, via: "dev" };
    }
    return { error: "需要登录后才能连接云端书房", status: 401 };
  }

  if (allowDevBypass(env, request)) {
    const { owner, cookie } = resolveOwner(request);
    return { playerId: owner, cookie, via: "dev" };
  }

  // Same-origin visits to the Cloudflare site keep cookie isolation.
  const { owner, cookie } = resolveOwner(request);
  return { playerId: owner, cookie, via: "site" };
}

export function isAuthFailure(value: PlayerIdentity | { error: string; status: number }): value is { error: string; status: number } {
  return "error" in value;
}
