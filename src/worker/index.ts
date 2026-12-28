import { detectEmotion, isEmotion } from "../lib/emotion";
import { emotionSpeechJa, fallbackReply } from "../lib/fallback";
import { parseGesture } from "../lib/interactionContext";
import { extractMemories } from "../lib/memoryExtract";
import { DEFAULT_PERSONA, type Emotion } from "../lib/types";
import { applyCors, preflightResponse, rejectDisallowedOrigin } from "./cors";
import { synthesizeJapaneseSpeech } from "./edgeTts";
import type { Env } from "./env";
import { clip, json, rateLimit, stripClientSecrets } from "./http";
import { completeChat, DEFAULT_MODEL, describeLlmError, envLlmConfig, type LlmConfig, type LlmTransport } from "./llm";
import { LlmRelay } from "./llmRelay";
import { checkCompliance, parseExtraKeywords } from "./compliance";
import { buildSystemPrompt } from "./systemPrompt";
import { isComplianceReason, moderateText, refusalPayload, safeOutputFallback } from "./moderation";
import { acquireQuota, peekQuota, QuotaGate, recordSpend, releaseQuota, estimateCostUsd, readQuotaConfig } from "./quota";
import { isAuthFailure, resolvePlayer, type PlayerIdentity } from "./toyAuth";
import { normalizeChatBase, safeFetch } from "./safeFetch";
import {
  addMemory,
  addMessage,
  clearMessages,
  deleteMemory,
  getPersona,
  listMemories,
  listMessages,
  savePersona,
  updateMemory,
} from "./store";

export { LlmRelay, QuotaGate };

const RELAY_NAME = "us-llm-proxy";
const RELAY_ORIGIN = "https://llm-relay.internal";

/** Stub of the US-jurisdiction relay Durable Object (always runs in a US data center). */
function usRelayStub(env: Env): DurableObjectStub | null {
  const ns = env.LLM_RELAY;
  if (!ns) return null;
  try {
    // "us" jurisdiction is supported by the runtime; older @cloudflare/workers-types only list "eu".
    const us = ns.jurisdiction("us" as Parameters<DurableObjectNamespace["jurisdiction"]>[0]);
    return us.get(us.idFromName(RELAY_NAME));
  } catch {
    return null;
  }
}

function isOfficialOpenAi(baseUrl: string): boolean {
  try {
    return new URL(normalizeChatBase(baseUrl)).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

type CfInfo = { colo?: string; country?: string };

function cfInfo(request: Request): { edge: string; country: string } {
  const cf = (request as Request & { cf?: CfInfo }).cf;
  return { edge: cf?.colo ?? "", country: cf?.country ?? "" };
}

/**
 * Route calls to api.openai.com through the US relay Durable Object.
 * Primary path: the DO alarm handler performs the OpenAI fetch outside the eyeball request,
 * so Cloudflare cannot carry the visitor's country (HK/CN) to api.openai.com.
 * Secondary path: direct fetch inside the DO request handler.
 * Last resort: direct fetch from the edge Worker.
 */
function relayTransport(env: Env, config: LlmConfig, request: Request): LlmTransport {
  const stub = usRelayStub(env);
  if (!stub || !isOfficialOpenAi(config.baseUrl)) return safeFetch;
  const { edge, country } = cfInfo(request);
  const call = async (path: string, url: string, init: RequestInit) => {
    const headers = new Headers(init.headers as HeadersInit | undefined);
    headers.set("x-relay-target", url);
    headers.set("x-relay-edge", edge);
    headers.set("x-relay-country", country);
    return stub.fetch(`${RELAY_ORIGIN}${path}`, {
      method: "POST",
      headers,
      body: typeof init.body === "string" ? init.body : undefined,
    });
  };
  const relayFailed = (r: Response) =>
    r.headers.get("x-relay-error") === "1" || (r.status === 404 && !r.headers.get("x-relay-colo"));
  return async (url, init, maxBytes) => {
    let response: Response | null = null;
    try {
      const r = await call("/job", url, init);
      if (!relayFailed(r)) response = r;
    } catch {
      response = null;
    }
    if (!response) {
      try {
        const r = await call("/forward", url, init);
        if (!relayFailed(r)) response = r;
      } catch {
        response = null;
      }
    }
    if (!response) {
      try {
        await stub.fetch(`${RELAY_ORIGIN}/record`, {
          method: "POST",
          body: JSON.stringify({ via: "direct-fallback", edge, country }),
        });
      } catch {
        // ignore
      }
      return safeFetch(url, init, maxBytes);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error("外部服务返回内容过大");
    return { response, bytes };
  };
}

async function relayLocation(env: Env): Promise<{ colo: string; loc: string; jurisdiction: string } | null> {
  const stub = usRelayStub(env);
  if (!stub) return null;
  try {
    const res = await stub.fetch(`${RELAY_ORIGIN}/where`);
    if (!res.ok) return null;
    return (await res.json()) as { colo: string; loc: string; jurisdiction: string };
  } catch {
    return null;
  }
}

function audioResponse(bytes: Uint8Array, type: string, cookie?: string, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({
    "content-type": type,
    "cache-control": "private, no-store",
    ...(extraHeaders ?? {}),
  });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(bytes.slice().buffer, { status: 200, headers });
}

async function requirePlayer(request: Request, env: Env): Promise<PlayerIdentity | Response> {
  const player = await resolvePlayer(request, env);
  if (isAuthFailure(player)) return json({ error: player.error, code: "UNAUTHORIZED" }, { status: player.status });
  return player;
}

function isPlayer(value: PlayerIdentity | Response): value is PlayerIdentity {
  return !(value instanceof Response);
}

async function handleApi(request: Request, env: Env, pathname: string): Promise<Response> {
  const method = request.method.toUpperCase();
  const denied = rejectDisallowedOrigin(request, env);
  if (denied) return denied;

  if (pathname === "/api/diag" && method === "GET") {
    const stub = usRelayStub(env);
    if (!stub) return json({ relay: false });
    const res = await stub.fetch(`${RELAY_ORIGIN}/diag`);
    return new Response(await res.text(), {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (pathname === "/api/status" && method === "GET") {
    const cf = (request as Request & { cf?: { colo?: string; country?: string } }).cf;
    const relay = await relayLocation(env);
    return json({
      llmConfigured: Boolean(envLlmConfig(env)),
      model: env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
      edgeColo: cf?.colo ?? "",
      relay: relay
        ? { enabled: true, colo: relay.colo, country: relay.loc, jurisdiction: relay.jurisdiction }
        : { enabled: false },
    });
  }

  const playerOrError = await requirePlayer(request, env);
  if (!isPlayer(playerOrError)) return playerOrError;
  const { playerId, cookie } = playerOrError;

  if (pathname === "/api/bootstrap" && method === "GET") {
    const [persona, memories, messages, quota] = await Promise.all([
      getPersona(env.DB, playerId),
      listMemories(env.DB, playerId),
      listMessages(env.DB, playerId, 60),
      peekQuota(env, playerId),
    ]);
    return json({ persona, memories, messages, llmConfigured: Boolean(envLlmConfig(env)), quota, playerId }, { cookie });
  }

  if (pathname === "/api/persona") {
    if (method === "GET") {
      return json({ persona: await getPersona(env.DB, playerId) }, { cookie });
    }
    if (method === "PUT") {
      if (!rateLimit(`persona:${playerId}`, 20, 60_000)) {
        return json({ error: "保存太频繁，请稍后再试" }, { status: 429, cookie });
      }
      const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!raw) return json({ error: "请求格式不正确" }, { status: 400, cookie });
      const body = stripClientSecrets(raw);
      const persona = {
        name: clip(body.name, 40) || DEFAULT_PERSONA.name,
        personality: clip(body.personality, 400) || DEFAULT_PERSONA.personality,
        likes: clip(body.likes, 120) || DEFAULT_PERSONA.likes,
        addressAs: clip(body.addressAs, 20) || DEFAULT_PERSONA.addressAs,
        systemPrompt: clip(body.systemPrompt, 2000),
      };
      await savePersona(env.DB, playerId, persona);
      return json({ persona }, { cookie });
    }
  }

  if (pathname === "/api/history") {
    if (method === "GET") {
      return json({ messages: await listMessages(env.DB, playerId, 80) }, { cookie });
    }
    if (method === "DELETE") {
      await clearMessages(env.DB, playerId);
      return json({ messages: [] }, { cookie });
    }
  }

  if (pathname === "/api/memory") {
    if (method === "GET") {
      return json({ memories: await listMemories(env.DB, playerId) }, { cookie });
    }
    if (method === "POST") {
      if (!rateLimit(`memory:${playerId}`, 40, 60_000)) {
        return json({ error: "操作太频繁，请稍后再试" }, { status: 429, cookie });
      }
      const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
      const content = clip(body?.content, 200);
      if (content.length < 2) return json({ error: "记忆内容太短" }, { status: 400, cookie });
      const memory = await addMemory(env.DB, playerId, content, "manual");
      return json({ memory, memories: await listMemories(env.DB, playerId) }, { cookie });
    }
    if (method === "PATCH" || method === "PUT") {
      const body = (await request.json().catch(() => null)) as { id?: unknown; content?: unknown } | null;
      const id = clip(body?.id, 80);
      const content = clip(body?.content, 200);
      if (!id || content.length < 2) return json({ error: "记忆内容不完整" }, { status: 400, cookie });
      const ok = await updateMemory(env.DB, playerId, id, content);
      if (!ok) return json({ error: "没有找到这条记忆" }, { status: 404, cookie });
      return json({ memories: await listMemories(env.DB, playerId) }, { cookie });
    }
    if (method === "DELETE") {
      const url = new URL(request.url);
      const id = clip(url.searchParams.get("id"), 80);
      if (!id) return json({ error: "缺少记忆编号" }, { status: 400, cookie });
      const ok = await deleteMemory(env.DB, playerId, id);
      if (!ok) return json({ error: "没有找到这条记忆" }, { status: 404, cookie });
      return json({ memories: await listMemories(env.DB, playerId) }, { cookie });
    }
  }

  if (pathname === "/api/chat" && method === "POST") {
    if (!rateLimit(`chat:${playerId}`, 24, 60_000)) {
      return json({ error: "说得太快了，请稍等片刻", code: "RATE_LIMIT" }, { status: 429, cookie });
    }

    const rawBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const body = stripClientSecrets(rawBody);
    const message = clip(body.message, 2000);
    if (!message) return json({ error: "请先写下一句话" }, { status: 400, cookie });
    const gesture = parseGesture(body.gesture);

    const hourRaw = typeof body.hour === "number" ? body.hour : new Date().getUTCHours();
    const hour = Math.min(23, Math.max(0, Math.floor(hourRaw)));
    const extraKeywords = parseExtraKeywords(env.EXTRA_BLOCKED_KEYWORDS);
    const earlyCompliance = checkCompliance(message, extraKeywords);
    if (!earlyCompliance.allowed) {
      const refused = refusalPayload(true);
      await addMessage(env.DB, playerId, "user", message);
      const assistant = await addMessage(env.DB, playerId, "assistant", refused.reply, refused.emotion, refused.speech_ja);
      return json(
        {
          ...refused,
          remembered: [],
          message: assistant,
          memories: await listMemories(env.DB, playerId),
        },
        { cookie },
      );
    }

    const quota = await acquireQuota(env, playerId);
    if (!quota.ok) {
      return json(
        { error: quota.error, code: quota.code, quota: quota.snapshot },
        { status: quota.status, cookie },
      );
    }

    try {
      const envConfig = envLlmConfig(env);
      const transport = envConfig ? relayTransport(env, envConfig, request) : undefined;
      const inputCheck = await moderateText({
        text: message,
        kind: "input",
        env,
        config: envConfig,
        transport,
      });
      if (!inputCheck.allowed) {
        const refused = refusalPayload(isComplianceReason(inputCheck.reason));
        await addMessage(env.DB, playerId, "user", message);
        const assistant = await addMessage(env.DB, playerId, "assistant", refused.reply, refused.emotion, refused.speech_ja);
        return json(
          {
            ...refused,
            remembered: [],
            message: assistant,
            memories: await listMemories(env.DB, playerId),
            quota: quota.snapshot,
          },
          { cookie },
        );
      }

      const [persona, memories, history] = await Promise.all([
        getPersona(env.DB, playerId),
        listMemories(env.DB, playerId),
        listMessages(env.DB, playerId, 16),
      ]);

      await addMessage(env.DB, playerId, "user", message);

      const extracted = extractMemories(message);
      let reply = "";
      let speechJa = "";
      let emotion: Emotion = "neutral";
      let source: "llm" | "fallback" = "fallback";
      let notice = "";
      let failure: unknown = null;
      const remembered: string[] = [];
      let usage: { promptTokens: number; completionTokens: number } | null = null;

      if (envConfig) {
        const system = buildSystemPrompt(persona, memories, gesture);
        try {
          const result = await completeChat({
            config: envConfig,
            system,
            history,
            message,
            transport,
          });
          reply = result.reply;
          speechJa = result.speechJa;
          emotion = result.emotion;
          source = "llm";
          usage = result.usage;
          const outputCheck = await moderateText({
            text: `${result.reply}\n${result.speechJa}`,
            kind: "output",
            env,
            config: envConfig,
            transport,
          });
          if (!outputCheck.allowed) {
            const safe = safeOutputFallback(isComplianceReason(outputCheck.reason));
            reply = safe.reply;
            speechJa = safe.speechJa;
            emotion = safe.emotion;
            source = "fallback";
            notice = "";
          } else {
            for (const item of gesture ? [] : result.remember) {
              const saved = await addMemory(env.DB, playerId, item.slice(0, 200), "auto");
              if (saved) remembered.push(saved.content);
            }
          }
        } catch (error) {
          failure = error;
          notice = `云端这会儿不给面子，本小姐先用书房里的本地陪伴继续听你说。（${describeLlmError(failure)}）`;
        }
      }

      if (!envConfig) {
        notice = "云端钥匙还没备好，本小姐先用本地陪伴继续听你说。";
      }

      if (!reply) {
        const local = fallbackReply({
          message,
          gesture,
          persona,
          memories,
          historyCount: history.length,
          hour,
        });
        reply = local.reply;
        speechJa = local.speechJa;
        emotion = local.emotion;
        source = "fallback";
      }

      if (!isEmotion(emotion)) emotion = detectEmotion(message, reply);
      if (!speechJa) speechJa = emotionSpeechJa(emotion);
      if (!checkCompliance(`${reply}\n${speechJa}`, extraKeywords).allowed) {
        const safe = safeOutputFallback(true);
        reply = safe.reply;
        speechJa = safe.speechJa;
        emotion = safe.emotion;
        source = "fallback";
        remembered.length = 0;
      }

      for (const item of extracted) {
        const saved = await addMemory(env.DB, playerId, item, "auto");
        if (saved) remembered.push(saved.content);
      }

      if (envConfig) {
        const config = readQuotaConfig(env);
        await recordSpend(env, estimateCostUsd(usage, message.length + reply.length, config));
      }

      const assistant = await addMessage(env.DB, playerId, "assistant", reply, emotion, speechJa);
      return json(
        {
          reply,
          speech_ja: speechJa,
          emotion,
          source,
          notice,
          remembered,
          message: assistant,
          memories: await listMemories(env.DB, playerId),
          quota: quota.snapshot,
        },
        { cookie },
      );
    } finally {
      await releaseQuota(env, quota.leaseId);
    }
  }

  if (pathname === "/api/tts" && method === "POST") {
    if (!rateLimit(`tts:${playerId}`, 20, 60_000)) {
      return json({ error: "语音请求太频繁，请稍后再试" }, { status: 429, cookie });
    }

    const body = stripClientSecrets((await request.json().catch(() => null)) as Record<string, unknown> | null);
    const text = clip(body.text, 800);
    if (!text) return json({ error: "缺少要朗读的日语句子" }, { status: 400, cookie });

    const rate = typeof body.rate === "number" ? body.rate : 1;
    const pitch = typeof body.pitch === "number" ? body.pitch : 1;
    const voice = clip(body.voice, 40) || "ja-JP-NanamiNeural";
    try {
      const result = await synthesizeJapaneseSpeech({ text, voice, rate, pitch });
      const extra: Record<string, string> = { "x-claude-voice": result.voice };
      if (result.fallback) extra["x-claude-voice-fallback"] = "1";
      return audioResponse(result.bytes, "audio/mpeg", cookie, extra);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "unknown";
      return json({ error: "日语语音暂时无法合成", detail }, { status: 502, cookie });
    }
  }

  return json({ error: "Not Found" }, { status: 404 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method.toUpperCase() === "OPTIONS") {
        return preflightResponse(request, env);
      }
      try {
        const response = await handleApi(request, env, url.pathname);
        return applyCors(response, request, env);
      } catch (err) {
        const message = err instanceof Error ? err.message : "服务内部错误";
        return applyCors(json({ error: message }, { status: 500 }), request, env);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
