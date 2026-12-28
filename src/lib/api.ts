import { getIdentityToken, isToyRuntime } from "./toyBridge";

const DEFAULT_TOY_API = "https://claude.ourforever.org";

export function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (typeof location !== "undefined" && isToyRuntime()) return DEFAULT_TOY_API;
  return "";
}

export function apiUrl(path: string): string {
  const base = resolveApiBase();
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${base}${clean}`;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = await getIdentityToken();
  if (token) {
    headers.set("authorization", `Bearer ${token}`);
    headers.set("x-toy-identity-token", token);
  }
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(apiUrl(path), {
    ...init,
    mode: "cors",
    credentials: resolveApiBase() ? "omit" : "same-origin",
    headers,
  });
}

export type ChatFailureKind = "quota" | "budget" | "concurrency" | "auth" | "network";

export function classifyChatFailure(status: number, code?: string): ChatFailureKind {
  if (code === "BUDGET_EXCEEDED" || status === 503) return "budget";
  if (code === "DAILY_USER_LIMIT" || code === "DAILY_GLOBAL_LIMIT") return "quota";
  if (code === "CONCURRENCY_USER" || code === "CONCURRENCY_GLOBAL") return "concurrency";
  if (status === 429) return "quota";
  if (status === 401 || status === 403) return "auth";
  return "network";
}
