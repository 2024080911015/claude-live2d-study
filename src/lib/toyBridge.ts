export type ToyProfile = {
  nickname: string;
  avatar: string;
  toyOpenId?: string;
};

export type ToySafetyResult = {
  passed: boolean;
  status: "ok" | "rejected" | "unavailable" | "skipped" | "rate_limited";
};

type ToyLike = {
  getIdentityToken?: () => Promise<unknown>;
  getUserProfile?: () => Promise<unknown>;
  checkInputSafety?: (input: { text: string; scene?: string }) => Promise<unknown>;
  isSupport?: (ability: string) => Promise<boolean>;
};

const TOKEN_REFRESH_MS = 60_000;
const RATE_LIMIT_CODE = 307044;

let cachedToken = "";
let cachedExpMs = 0;
let inflight: Promise<string> | null = null;

function toyApi(): ToyLike | null {
  if (typeof window === "undefined") return null;
  const toy = (window as Window & { toy?: ToyLike }).toy;
  return toy && typeof toy === "object" ? toy : null;
}

export function isToyRuntime(): boolean {
  if (typeof location === "undefined") return false;
  const host = location.hostname.toLowerCase();
  const onBilibili = host === "bilibili.com" || host.endsWith(".bilibili.com")
    || host === "bilibilitoy.com" || host.endsWith(".bilibilitoy.com");
  if (!onBilibili) return false;
  return Boolean(toyApi()) || /\/toy\//.test(location.pathname);
}

function errorCode(error: unknown): number {
  if (!error || typeof error !== "object") return 0;
  const code = (error as { code?: unknown }).code;
  return typeof code === "number" ? code : Number(code) || 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeExpMs(token: string): number {
  try {
    const part = token.split(".")[1];
    if (!part) return Date.now() + 8 * 60_000;
    const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp * 1000 : Date.now() + 8 * 60_000;
  } catch {
    return Date.now() + 8 * 60_000;
  }
}

function readToken(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    const record = value as { token?: unknown; identityToken?: unknown; data?: { token?: unknown } };
    const token = record.token ?? record.identityToken ?? record.data?.token;
    return typeof token === "string" ? token.trim() : "";
  }
  return "";
}

async function withBackoff<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  let delay = 400;
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await run();
    } catch (error) {
      last = error;
      if (errorCode(error) !== RATE_LIMIT_CODE || i === attempts - 1) throw error;
      await sleep(delay);
      delay *= 2;
    }
  }
  throw last;
}

export async function getIdentityToken(force = false): Promise<string> {
  if (!isToyRuntime()) return "";
  const toy = toyApi();
  if (!toy?.getIdentityToken) return "";
  const now = Date.now();
  if (!force && cachedToken && cachedExpMs - TOKEN_REFRESH_MS > now) return cachedToken;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const raw = await withBackoff(() => toy.getIdentityToken!());
      const token = readToken(raw);
      cachedToken = token;
      cachedExpMs = token ? decodeExpMs(token) : 0;
      return token;
    } catch {
      return cachedToken && cachedExpMs > Date.now() ? cachedToken : "";
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export async function getUserProfile(): Promise<ToyProfile | null> {
  if (!isToyRuntime()) return null;
  const toy = toyApi();
  if (!toy?.getUserProfile) return null;
  try {
    const raw = await withBackoff(() => toy.getUserProfile!());
    if (!raw || typeof raw !== "object") return null;
    const record = raw as {
      status?: string;
      nickname?: string;
      avatar?: string;
      toyOpenId?: string;
      data?: { nickname?: string; avatar?: string; toyOpenId?: string; status?: string };
    };
    const status = record.status ?? record.data?.status;
    if (status && status !== "ok") return null;
    const nickname = (record.nickname ?? record.data?.nickname ?? "").trim();
    const avatar = (record.avatar ?? record.data?.avatar ?? "").trim();
    const toyOpenId = (record.toyOpenId ?? record.data?.toyOpenId ?? "").trim();
    if (!nickname && !toyOpenId) return null;
    return { nickname, avatar, toyOpenId: toyOpenId || undefined };
  } catch {
    return null;
  }
}

export async function checkInputSafety(text: string, scene = "chat.message"): Promise<ToySafetyResult> {
  const toy = toyApi();
  if (!isToyRuntime() || !toy?.checkInputSafety) return { passed: true, status: "skipped" };
  const bytes = new TextEncoder().encode(text).length;
  if (!text.trim() || bytes > 16384) return { passed: false, status: "rejected" };
  try {
    const raw = await toy.checkInputSafety({ text, scene });
    const record = (raw && typeof raw === "object" ? raw : {}) as { status?: string; passed?: boolean };
    if (record.status === "ok") return { passed: record.passed === true, status: "ok" };
    if (record.status === "rejected") return { passed: false, status: "rejected" };
    return { passed: false, status: "unavailable" };
  } catch (error) {
    if (errorCode(error) === RATE_LIMIT_CODE) return { passed: true, status: "rate_limited" };
    return { passed: false, status: "unavailable" };
  }
}

export function peekCachedPlayerHint(): string {
  if (!cachedToken) return "";
  try {
    const part = cachedToken.split(".")[1];
    if (!part) return "";
    const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
    const payload = JSON.parse(atob(padded)) as { sub?: string; uid?: string | number; toyOpenId?: string };
    const id = payload.sub ?? payload.toyOpenId ?? payload.uid;
    return id != null && String(id).trim() ? `bili:${String(id).trim()}` : "";
  } catch {
    return "";
  }
}

export function resetToyBridgeForTests() {
  cachedToken = "";
  cachedExpMs = 0;
  inflight = null;
}
