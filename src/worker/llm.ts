import { isEmotion } from "../lib/emotion";
import { emotionSpeechJa } from "../lib/fallback";
import type { ChatMessage, Emotion } from "../lib/types";
import type { Env } from "./env";
import { normalizeChatBase, safeFetch } from "./safeFetch";

export const DEFAULT_MODEL = "gpt-6-luna";

export type LlmConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

export function envLlmConfig(env: Env): LlmConfig | null {
  const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: normalizeChatBase(env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1"),
    model: env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
  };
}

type ParsedReply = {
  reply: string;
  speechJa: string;
  emotion: Emotion;
  remember: string[];
  usage: { promptTokens: number; completionTokens: number } | null;
};

/** Extract every balanced top-level {...} block from text (ignoring braces inside strings). */
function extractJsonObjects(text: string): Array<{ start: number; end: number; text: string }> {
  const out: Array<{ start: number; end: number; text: string }> = [];
  let depth = 0;
  let begin = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && depth > 0) {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) begin = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && begin >= 0) {
        out.push({ start: begin, end: i + 1, text: text.slice(begin, i + 1) });
        begin = -1;
      }
    }
  }
  return out;
}

function lenientJson(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    // Trailing commas are the most common slip.
    try {
      const value = JSON.parse(text.replace(/,\s*([}\]])/g, "$1")) as unknown;
      return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

function stripFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseModelJson(raw: string): ParsedReply | null {
  const cleaned = stripFences(raw);
  const blocks = extractJsonObjects(cleaned);
  for (const block of blocks) {
    const data = lenientJson(block.text);
    if (!data) continue;
    let reply = typeof data.reply === "string" ? data.reply.trim() : "";
    if (!reply) {
      // Some answers put the Chinese line before the JSON object that only carries speech_ja / emotion.
      const before = stripFences(cleaned.slice(0, block.start)).replace(/```(?:json)?/gi, "").trim();
      if (before && !before.includes("{")) reply = before;
    }
    if (!reply) continue;
    const remember = Array.isArray(data.remember)
      ? data.remember
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const emotion = isEmotion(data.emotion) ? data.emotion : "neutral";
    const speechRaw =
      typeof data.speech_ja === "string"
        ? data.speech_ja
        : typeof data.speechJa === "string"
          ? data.speechJa
          : "";
    return {
      reply: reply.slice(0, 1200),
      speechJa: speechRaw.trim().slice(0, 800) || emotionSpeechJa(emotion),
      emotion,
      remember,
      usage: null,
    };
  }
  return null;
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : typeof (part as { text?: unknown })?.text === "string" ? (part as { text: string }).text : ""))
      .join("");
  }
  return "";
}

export class LlmError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Transport used for the outbound model request. Defaults to a direct fetch from the edge
 * Worker; the chat handler swaps in the US Durable Object relay for the official OpenAI API.
 */
export type LlmTransport = (
  url: string,
  init: RequestInit,
  maxBytes: number,
) => Promise<{ response: Response; bytes: Uint8Array }>;

/** Short, non-secret reason for a failed model call, e.g. "403 地区限制", "429", "超时". */
export function describeLlmError(error: unknown): string {
  if (error instanceof LlmError) {
    if (error.code === "relay_unavailable") return "美国中转不可用";
    if (error.status === 403 && /unsupported_country|region|territory/i.test(error.code)) return "403 地区限制";
    if (error.status === 401) return "401 密钥无效";
    if (error.status === 403) return error.code ? `403 ${error.code.slice(0, 40)}` : "403";
    if (error.status === 404) return "404 模型或地址不存在";
    if (error.status) return String(error.status);
    return "无响应";
  }
  if (error instanceof Error) {
    if (error.name === "AbortError" || /abort|timed? ?out|超时/i.test(error.message)) return "超时";
    if (/重定向/.test(error.message)) return "重定向被拒绝";
    if (/过大/.test(error.message)) return "返回内容过大";
  }
  return "网络错误";
}

async function requestOnce(
  config: LlmConfig,
  messages: Array<{ role: string; content: string }>,
  extra: Record<string, unknown>,
  transport: LlmTransport = safeFetch,
) {
  const base = normalizeChatBase(config.baseUrl);
  const endpoint = `${base}/chat/completions`;
  const { response, bytes } = await transport(
    endpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        ...extra,
      }),
    },
    1_000_000,
  );
  const text = new TextDecoder().decode(bytes);
  if (!response.ok) {
    let code = "";
    if (response.headers.get("x-relay-error") === "1") code = "relay_unavailable";
    else {
      try {
        const err = (JSON.parse(text) as { error?: { code?: unknown; type?: unknown } }).error;
        const c = typeof err?.code === "string" ? err.code : typeof err?.type === "string" ? err.type : "";
        code = c.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 60);
      } catch {
        code = "";
      }
    }
    throw new LlmError(`模型服务返回 ${response.status}`, response.status, code);
  }
  let payload: {
    choices?: Array<{ message?: { content?: unknown; refusal?: unknown }; finish_reason?: string }>;
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  };
  try {
    payload = JSON.parse(text);
  } catch {
    throw new LlmError("模型服务返回了无法解析的内容", 502);
  }
  const promptTokens = typeof payload.usage?.prompt_tokens === "number" ? payload.usage.prompt_tokens : 0;
  const completionTokens = typeof payload.usage?.completion_tokens === "number" ? payload.usage.completion_tokens : 0;
  return {
    content: contentToText(payload.choices?.[0]?.message?.content),
    finish: payload.choices?.[0]?.finish_reason ?? "",
    usage: promptTokens || completionTokens ? { promptTokens, completionTokens } : null,
  };
}

export async function completeChat(input: {
  config: LlmConfig;
  system: string;
  history: ChatMessage[];
  message: string;
  transport?: LlmTransport;
}): Promise<ParsedReply> {
  const messages = [
    { role: "system", content: input.system },
    ...input.history.slice(-12).map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: input.message },
  ];
  // Newer reasoning models (e.g. gpt-6-luna) reject any temperature other than the default (1),
  // so temperature is intentionally omitted and the model default is used.
  // Ask for a JSON object; if a custom endpoint rejects response_format, retry without it.
  const transport = input.transport ?? safeFetch;
  let result: { content: string; finish: string; usage: { promptTokens: number; completionTokens: number } | null };
  try {
    result = await requestOnce(input.config, messages, { response_format: { type: "json_object" } }, transport);
  } catch (error) {
    if (error instanceof LlmError && (error.status === 400 || error.status === 404 || error.status === 422)) {
      result = await requestOnce(input.config, messages, {}, transport);
    } else if (!(error instanceof LlmError) || error.status === 429 || error.status >= 500) {
      // One retry for transient network errors / rate limits / upstream 5xx.
      result = await requestOnce(input.config, messages, {}, transport);
    } else {
      throw error;
    }
  }
  if (!result.content.trim() && result.finish === "length") {
    // Reasoning models occasionally spend the whole budget thinking; give it one more try.
    result = await requestOnce(input.config, messages, {}, transport);
  }
  const parsed = parseModelJson(result.content);
  if (parsed) return { ...parsed, usage: result.usage };
  // Plain-text answer: never show raw JSON fragments to the user.
  const reply = stripFences(result.content)
    .replace(/\{[\s\S]*\}\s*$/, "")
    .trim()
    .slice(0, 1200);
  if (!reply) throw new LlmError("模型没有返回可用内容", 502);
  return { reply, speechJa: emotionSpeechJa("neutral"), emotion: "neutral", remember: [], usage: result.usage };
}
