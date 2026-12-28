import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { BUDGET_ERROR_ZH, CONCURRENCY_ERROR_ZH, QUOTA_ERROR_ZH } from "../lib/safetyCopy";

export type QuotaConfig = {
  dailyUserLimit: number;
  dailyGlobalLimit: number;
  maxConcurrentPerUser: number;
  maxConcurrentGlobal: number;
  maxTotalSpendUsd: number;
  inputCostPer1M: number;
  outputCostPer1M: number;
};

export type QuotaSnapshot = {
  remainingUser: number;
  remainingGlobal: number;
  dailyUserLimit: number;
  dailyGlobalLimit: number;
  spendUsd: number;
  maxTotalSpendUsd: number;
};

export type AcquireResult =
  | { ok: true; leaseId: string; snapshot: QuotaSnapshot }
  | { ok: false; status: number; code: string; error: string; snapshot: QuotaSnapshot };

type Lease = { playerId: string; expires: number };

type QuotaState = {
  day: string;
  userCounts: Record<string, number>;
  globalCount: number;
  spendUsd: number;
  leases: Record<string, Lease>;
};

const LEASE_TTL_MS = 60_000;
const memoryState: QuotaState = emptyState(chinaDay());

function num(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function readQuotaConfig(env: Env): QuotaConfig {
  return {
    dailyUserLimit: Math.max(1, Math.floor(num(env.DAILY_USER_LIMIT, 30))),
    dailyGlobalLimit: Math.max(1, Math.floor(num(env.DAILY_GLOBAL_LIMIT, 2000))),
    maxConcurrentPerUser: Math.max(1, Math.floor(num(env.MAX_CONCURRENT_PER_USER, 1))),
    maxConcurrentGlobal: Math.max(1, Math.floor(num(env.MAX_CONCURRENT_GLOBAL, 20))),
    maxTotalSpendUsd: num(env.MAX_TOTAL_SPEND_USD, 10),
    inputCostPer1M: num(env.INPUT_COST_PER_1M_USD, 0.15),
    outputCostPer1M: num(env.OUTPUT_COST_PER_1M_USD, 0.6),
  };
}

export function chinaDay(now = Date.now()): string {
  const shifted = new Date(now + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function emptyState(day: string): QuotaState {
  return { day, userCounts: {}, globalCount: 0, spendUsd: 0, leases: {} };
}

function prune(state: QuotaState, now: number): QuotaState {
  const day = chinaDay(now);
  const next = state.day === day ? { ...state, userCounts: { ...state.userCounts }, leases: { ...state.leases } } : emptyState(day);
  if (state.day !== day) next.spendUsd = state.spendUsd;
  for (const [id, lease] of Object.entries(next.leases)) {
    if (lease.expires <= now) delete next.leases[id];
  }
  return next;
}

function snapshotOf(state: QuotaState, playerId: string, config: QuotaConfig): QuotaSnapshot {
  const used = state.userCounts[playerId] ?? 0;
  return {
    remainingUser: Math.max(0, config.dailyUserLimit - used),
    remainingGlobal: Math.max(0, config.dailyGlobalLimit - state.globalCount),
    dailyUserLimit: config.dailyUserLimit,
    dailyGlobalLimit: config.dailyGlobalLimit,
    spendUsd: Number(state.spendUsd.toFixed(6)),
    maxTotalSpendUsd: config.maxTotalSpendUsd,
  };
}

function acquireOnState(state: QuotaState, playerId: string, config: QuotaConfig, now: number): { state: QuotaState; result: AcquireResult } {
  const next = prune(state, now);
  const snap = snapshotOf(next, playerId, config);
  if (next.spendUsd >= config.maxTotalSpendUsd) {
    return {
      state: next,
      result: { ok: false, status: 503, code: "BUDGET_EXCEEDED", error: BUDGET_ERROR_ZH, snapshot: snap },
    };
  }
  if ((next.userCounts[playerId] ?? 0) >= config.dailyUserLimit) {
    return {
      state: next,
      result: { ok: false, status: 429, code: "DAILY_USER_LIMIT", error: QUOTA_ERROR_ZH, snapshot: snap },
    };
  }
  if (next.globalCount >= config.dailyGlobalLimit) {
    return {
      state: next,
      result: { ok: false, status: 429, code: "DAILY_GLOBAL_LIMIT", error: "今日云端对话总额度已用完", snapshot: snap },
    };
  }
  const leases = Object.values(next.leases);
  const userInflight = leases.filter((lease) => lease.playerId === playerId).length;
  if (userInflight >= config.maxConcurrentPerUser) {
    return {
      state: next,
      result: { ok: false, status: 429, code: "CONCURRENCY_USER", error: CONCURRENCY_ERROR_ZH, snapshot: snap },
    };
  }
  if (leases.length >= config.maxConcurrentGlobal) {
    return {
      state: next,
      result: { ok: false, status: 429, code: "CONCURRENCY_GLOBAL", error: "云端这会儿有点忙", snapshot: snap },
    };
  }
  const leaseId = crypto.randomUUID();
  next.leases[leaseId] = { playerId, expires: now + LEASE_TTL_MS };
  next.userCounts[playerId] = (next.userCounts[playerId] ?? 0) + 1;
  next.globalCount += 1;
  return { state: next, result: { ok: true, leaseId, snapshot: snapshotOf(next, playerId, config) } };
}

function releaseOnState(state: QuotaState, leaseId: string, now: number): QuotaState {
  const next = prune(state, now);
  delete next.leases[leaseId];
  return next;
}

function addSpendOnState(state: QuotaState, usd: number, now: number): QuotaState {
  const next = prune(state, now);
  next.spendUsd = Math.max(0, next.spendUsd + Math.max(0, usd));
  return next;
}

export function estimateCostUsd(
  usage: { promptTokens?: number; completionTokens?: number } | null,
  fallbackChars: number,
  config: QuotaConfig,
): number {
  const prompt = usage?.promptTokens && usage.promptTokens > 0 ? usage.promptTokens : Math.ceil(fallbackChars / 2);
  const completion = usage?.completionTokens && usage.completionTokens > 0 ? usage.completionTokens : Math.ceil(fallbackChars / 3);
  return (prompt / 1_000_000) * config.inputCostPer1M + (completion / 1_000_000) * config.outputCostPer1M;
}

async function loadKv(env: Env): Promise<QuotaState | null> {
  if (!env.QUOTA_KV) return null;
  const raw = await env.QUOTA_KV.get("quota-state");
  if (!raw) return emptyState(chinaDay());
  try {
    return JSON.parse(raw) as QuotaState;
  } catch {
    return emptyState(chinaDay());
  }
}

async function saveKv(env: Env, state: QuotaState): Promise<void> {
  if (!env.QUOTA_KV) return;
  await env.QUOTA_KV.put("quota-state", JSON.stringify(state));
}

function quotaStub(env: Env): DurableObjectStub | null {
  if (!env.QUOTA) return null;
  return env.QUOTA.get(env.QUOTA.idFromName("global-quota"));
}

async function callDo<T>(env: Env, path: string, body: unknown): Promise<T | null> {
  const stub = quotaStub(env);
  if (!stub) return null;
  const response = await stub.fetch(`https://quota.internal${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return null;
  return (await response.json()) as T;
}

export async function acquireQuota(env: Env, playerId: string): Promise<AcquireResult> {
  const config = readQuotaConfig(env);
  const fromDo = await callDo<AcquireResult>(env, "/acquire", { playerId, config });
  if (fromDo) return fromDo;

  const kv = await loadKv(env);
  if (kv) {
    const { state, result } = acquireOnState(kv, playerId, config, Date.now());
    await saveKv(env, state);
    return result;
  }

  const { state, result } = acquireOnState(memoryState, playerId, config, Date.now());
  memoryState.day = state.day;
  memoryState.userCounts = state.userCounts;
  memoryState.globalCount = state.globalCount;
  memoryState.spendUsd = state.spendUsd;
  memoryState.leases = state.leases;
  return result;
}

export async function releaseQuota(env: Env, leaseId: string): Promise<void> {
  if (!leaseId) return;
  const fromDo = await callDo<{ ok: boolean }>(env, "/release", { leaseId });
  if (fromDo) return;
  const kv = await loadKv(env);
  if (kv) {
    await saveKv(env, releaseOnState(kv, leaseId, Date.now()));
    return;
  }
  const next = releaseOnState(memoryState, leaseId, Date.now());
  memoryState.leases = next.leases;
}

export async function recordSpend(env: Env, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  const fromDo = await callDo<{ ok: boolean }>(env, "/spend", { usd });
  if (fromDo) return;
  const kv = await loadKv(env);
  if (kv) {
    await saveKv(env, addSpendOnState(kv, usd, Date.now()));
    return;
  }
  const next = addSpendOnState(memoryState, usd, Date.now());
  memoryState.spendUsd = next.spendUsd;
}

export async function peekQuota(env: Env, playerId: string): Promise<QuotaSnapshot> {
  const config = readQuotaConfig(env);
  const fromDo = await callDo<QuotaSnapshot>(env, "/peek", { playerId, config });
  if (fromDo) return fromDo;
  const kv = (await loadKv(env)) ?? memoryState;
  return snapshotOf(prune(kv, Date.now()), playerId, config);
}

/** Test helper: reset the in-memory fallback store. */
export function resetMemoryQuota(): void {
  const fresh = emptyState(chinaDay());
  memoryState.day = fresh.day;
  memoryState.userCounts = {};
  memoryState.globalCount = 0;
  memoryState.spendUsd = 0;
  memoryState.leases = {};
}

export class QuotaGate extends DurableObject<Env> {
  private async read(): Promise<QuotaState> {
    return (await this.ctx.storage.get<QuotaState>("state")) ?? emptyState(chinaDay());
  }

  private async write(state: QuotaState): Promise<void> {
    await this.ctx.storage.put("state", state);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = (await request.json().catch(() => ({}))) as {
      playerId?: string;
      leaseId?: string;
      usd?: number;
      config?: QuotaConfig;
    };
    const config = body.config ?? readQuotaConfig(this.env);
    const now = Date.now();

    if (url.pathname === "/acquire") {
      const current = await this.read();
      const { state, result } = acquireOnState(current, String(body.playerId ?? ""), config, now);
      await this.write(state);
      return Response.json(result);
    }
    if (url.pathname === "/release") {
      const current = await this.read();
      await this.write(releaseOnState(current, String(body.leaseId ?? ""), now));
      return Response.json({ ok: true });
    }
    if (url.pathname === "/spend") {
      const current = await this.read();
      await this.write(addSpendOnState(current, Number(body.usd ?? 0), now));
      return Response.json({ ok: true });
    }
    if (url.pathname === "/peek") {
      const current = prune(await this.read(), now);
      return Response.json(snapshotOf(current, String(body.playerId ?? ""), config));
    }
    return new Response("Not Found", { status: 404 });
  }
}
