import { detectEmotion, isEmotion } from "../lib/emotion";
import { buildSystemPrompt, emotionSpeechJa, fallbackReply } from "../lib/fallback";
import { extractMemories } from "../lib/memoryExtract";
import { DEFAULT_PERSONA, type Emotion } from "../lib/types";
import { synthesizeJapaneseSpeech } from "./edgeTts";
import type { Env } from "./env";
import { clip, json, rateLimit, rejectCrossSite } from "./http";
import { completeChat, DEFAULT_MODEL, envLlmConfig, type LlmConfig } from "./llm";
import { resolveOwner } from "./owner";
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

function userLlmConfig(body: Record<string, unknown>): LlmConfig | null {
  const apiKey = clip(body.apiKey, 300);
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: normalizeChatBase(clip(body.baseUrl, 300) || "https://api.openai.com/v1"),
    model: clip(body.model, 80) || DEFAULT_MODEL,
  };
}

function speechUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/audio/speech") || trimmed.endsWith("/tts") || trimmed.includes("?")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/audio/speech`;
  return trimmed;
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

async function handleApi(request: Request, env: Env, pathname: string): Promise<Response> {
  const method = request.method.toUpperCase();

  if (pathname === "/api/status" && method === "GET") {
    return json({ llmConfigured: Boolean(envLlmConfig(env)) });
  }

  if (pathname === "/api/bootstrap" && method === "GET") {
    const { owner, cookie } = resolveOwner(request);
    const [persona, memories, messages] = await Promise.all([
      getPersona(env.DB, owner),
      listMemories(env.DB, owner),
      listMessages(env.DB, owner, 60),
    ]);
    return json({ persona, memories, messages, llmConfigured: Boolean(envLlmConfig(env)) }, { cookie });
  }

  if (pathname === "/api/persona") {
    if (method === "GET") {
      const { owner, cookie } = resolveOwner(request);
      return json({ persona: await getPersona(env.DB, owner) }, { cookie });
    }
    if (method === "PUT") {
      const blocked = rejectCrossSite(request);
      if (blocked) return blocked;
      const { owner, cookie } = resolveOwner(request);
      if (!rateLimit(`persona:${owner}`, 20, 60_000)) {
        return json({ error: "保存太频繁，请稍后再试" }, { status: 429, cookie });
      }
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return json({ error: "请求格式不正确" }, { status: 400, cookie });
      const persona = {
        name: clip(body.name, 40) || DEFAULT_PERSONA.name,
        personality: clip(body.personality, 400) || DEFAULT_PERSONA.personality,
        likes: clip(body.likes, 120) || DEFAULT_PERSONA.likes,
        addressAs: clip(body.addressAs, 20) || DEFAULT_PERSONA.addressAs,
        systemPrompt: clip(body.systemPrompt, 2000),
      };
      await savePersona(env.DB, owner, persona);
      return json({ persona }, { cookie });
    }
  }

  if (pathname === "/api/history") {
    if (method === "GET") {
      const { owner, cookie } = resolveOwner(request);
      return json({ messages: await listMessages(env.DB, owner, 80) }, { cookie });
    }
    if (method === "DELETE") {
      const blocked = rejectCrossSite(request);
      if (blocked) return blocked;
      const { owner, cookie } = resolveOwner(request);
      await clearMessages(env.DB, owner);
      return json({ messages: [] }, { cookie });
    }
  }

  if (pathname === "/api/memory") {
    if (method === "GET") {
      const { owner, cookie } = resolveOwner(request);
      return json({ memories: await listMemories(env.DB, owner) }, { cookie });
    }
    if (method === "POST") {
      const blocked = rejectCrossSite(request);
      if (blocked) return blocked;
      const { owner, cookie } = resolveOwner(request);
      if (!rateLimit(`memory:${owner}`, 40, 60_000)) {
        return json({ error: "操作太频繁，请稍后再试" }, { status: 429, cookie });
      }
      const body = (await request.json().catch(() => null)) as { content?: unknown } | null;
      const content = clip(body?.content, 200);
      if (content.length < 2) return json({ error: "记忆内容太短" }, { status: 400, cookie });
      const memory = await addMemory(env.DB, owner, content, "manual");
      return json({ memory, memories: await listMemories(env.DB, owner) }, { cookie });
    }
    if (method === "PATCH" || method === "PUT") {
      const blocked = rejectCrossSite(request);
      if (blocked) return blocked;
      const { owner, cookie } = resolveOwner(request);
      const body = (await request.json().catch(() => null)) as { id?: unknown; content?: unknown } | null;
      const id = clip(body?.id, 80);
      const content = clip(body?.content, 200);
      if (!id || content.length < 2) return json({ error: "记忆内容不完整" }, { status: 400, cookie });
      const ok = await updateMemory(env.DB, owner, id, content);
      if (!ok) return json({ error: "没有找到这条记忆" }, { status: 404, cookie });
      return json({ memories: await listMemories(env.DB, owner) }, { cookie });
    }
    if (method === "DELETE") {
      const blocked = rejectCrossSite(request);
      if (blocked) return blocked;
      const { owner, cookie } = resolveOwner(request);
      const url = new URL(request.url);
      const id = clip(url.searchParams.get("id"), 80);
      if (!id) return json({ error: "缺少记忆编号" }, { status: 400, cookie });
      const ok = await deleteMemory(env.DB, owner, id);
      if (!ok) return json({ error: "没有找到这条记忆" }, { status: 404, cookie });
      return json({ memories: await listMemories(env.DB, owner) }, { cookie });
    }
  }

  if (pathname === "/api/chat" && method === "POST") {
    const blocked = rejectCrossSite(request);
    if (blocked) return blocked;
    const { owner, cookie } = resolveOwner(request);
    if (!rateLimit(`chat:${owner}`, 24, 60_000)) {
      return json({ error: "说得太快了，请稍等片刻" }, { status: 429, cookie });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const message = clip(body?.message, 2000);
    if (!message) return json({ error: "请先写下一句话" }, { status: 400, cookie });

    const hourRaw = typeof body?.hour === "number" ? body.hour : new Date().getUTCHours();
    const hour = Math.min(23, Math.max(0, Math.floor(hourRaw)));

    const [persona, memories, history] = await Promise.all([
      getPersona(env.DB, owner),
      listMemories(env.DB, owner),
      listMessages(env.DB, owner, 16),
    ]);

    await addMessage(env.DB, owner, "user", message);

    const extracted = extractMemories(message);
    // A key typed into the browser settings is only an optional override. If that custom
    // key/base URL/model fails (invalid key, stale model name such as gpt-4o-mini, bad URL),
    // fall back to the site's own configured model (env OPENAI_MODEL, gpt-6-luna) instead of
    // dropping straight to the local scripted replies. Without a custom key the browser's
    // model/baseUrl values are ignored entirely.
    const userConfig = body ? userLlmConfig(body) : null;
    const envConfig = envLlmConfig(env);
    const config = userConfig ?? envConfig;
    let reply = "";
    let speechJa = "";
    let emotion: Emotion = "neutral";
    let source: "llm" | "fallback" = "fallback";
    let notice = "";
    const remembered: string[] = [];

    if (config) {
      try {
        const result = await completeChat({
          config,
          system: buildSystemPrompt(persona, memories),
          history,
          message,
        });
        reply = result.reply;
        speechJa = result.speechJa;
        emotion = result.emotion;
        source = "llm";
        for (const item of result.remember) {
          const saved = await addMemory(env.DB, owner, item.slice(0, 200), "auto");
          if (saved) remembered.push(saved.content);
        }
      } catch {
        let recovered = false;
        if (userConfig && envConfig) {
          try {
            const result = await completeChat({
              config: envConfig,
              system: buildSystemPrompt(persona, memories),
              history,
              message,
            });
            reply = result.reply;
            speechJa = result.speechJa;
            emotion = result.emotion;
            source = "llm";
            recovered = true;
            for (const item of result.remember) {
              const saved = await addMemory(env.DB, owner, item.slice(0, 200), "auto");
              if (saved) remembered.push(saved.content);
            }
          } catch {
            recovered = false;
          }
        }
        if (!recovered) {
          notice = "云端模型暂时不可用，已改由书房里的克劳德继续陪你说话。";
        }
      }
    }

    if (!reply) {
      const local = fallbackReply({
        message,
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

    for (const item of extracted) {
      const saved = await addMemory(env.DB, owner, item, "auto");
      if (saved) remembered.push(saved.content);
    }

    const assistant = await addMessage(env.DB, owner, "assistant", reply, emotion, speechJa);
    return json(
      {
        reply,
        speech_ja: speechJa,
        emotion,
        source,
        notice,
        remembered,
        message: assistant,
        memories: await listMemories(env.DB, owner),
      },
      { cookie },
    );
  }

  if (pathname === "/api/tts" && method === "POST") {
    const blocked = rejectCrossSite(request);
    if (blocked) return blocked;
    const { owner, cookie } = resolveOwner(request);
    if (!rateLimit(`tts:${owner}`, 20, 60_000)) {
      return json({ error: "语音请求太频繁，请稍后再试" }, { status: 429, cookie });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const text = clip(body?.text, 800);
    if (!text) return json({ error: "缺少要朗读的日语句子" }, { status: 400, cookie });

    const endpoint = clip(body?.endpoint, 400);
    const custom = body?.custom === true && endpoint.length > 0;

    if (custom) {
      const apiKey = clip(body?.apiKey, 300);
      const voice = clip(body?.voice, 80) || "alloy";
      const model = clip(body?.model, 80) || "tts-1";
      try {
        const url = speechUrl(endpoint);
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;
        const payload = url.includes("/audio/speech")
          ? { model, voice, input: text, response_format: "mp3" }
          : { text, voice, input: text, speech_ja: text };
        const { response, bytes } = await safeFetch(
          url,
          { method: "POST", headers, body: JSON.stringify(payload) },
          8_000_000,
        );
        if (!response.ok) return json({ error: "外部语音服务暂时不可用" }, { status: 502, cookie });
        const type = response.headers.get("content-type") || "audio/mpeg";
        if (!type.startsWith("audio/") && !type.includes("octet-stream") && !type.includes("mpeg")) {
          return json({ error: "外部语音服务没有返回音频" }, { status: 502, cookie });
        }
        return audioResponse(bytes, type.startsWith("audio/") ? type : "audio/mpeg", cookie);
      } catch (error) {
        const message = error instanceof Error ? error.message : "语音合成失败";
        return json({ error: message }, { status: 400, cookie });
      }
    }

    const rate = typeof body?.rate === "number" ? body.rate : 1;
    const pitch = typeof body?.pitch === "number" ? body.pitch : 1;
    const voice = clip(body?.voice, 40) || "ja-JP-NanamiNeural";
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
      try {
        return await handleApi(request, env, url.pathname);
      } catch (err) {
        const message = err instanceof Error ? err.message : "服务内部错误";
        return json({ error: message }, { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  },
};
