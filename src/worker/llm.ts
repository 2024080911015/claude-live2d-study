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

function parseModelJson(raw: string): { reply: string; speechJa: string; emotion: Emotion; remember: string[] } | null {
  const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(trimmed.slice(start, end + 1)) as {
      reply?: unknown;
      speech_ja?: unknown;
      speechJa?: unknown;
      emotion?: unknown;
      remember?: unknown;
    };
    if (typeof data.reply !== "string" || !data.reply.trim()) return null;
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
      reply: data.reply.trim().slice(0, 1200),
      speechJa: speechRaw.trim().slice(0, 800) || emotionSpeechJa(emotion),
      emotion,
      remember,
    };
  } catch {
    return null;
  }
}

export async function completeChat(input: {
  config: LlmConfig;
  system: string;
  history: ChatMessage[];
  message: string;
}): Promise<{ reply: string; speechJa: string; emotion: Emotion; remember: string[] }> {
  const base = normalizeChatBase(input.config.baseUrl);
  const endpoint = `${base}/chat/completions`;
  const messages = [
    { role: "system", content: input.system },
    ...input.history.slice(-12).map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: input.message },
  ];
  // Newer reasoning models (e.g. gpt-6-luna) reject any temperature other than the default (1),
  // so temperature is intentionally omitted and the model default is used.
  const { response, bytes } = await safeFetch(
    endpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.config.apiKey}`,
      },
      body: JSON.stringify({
        model: input.config.model,
        messages,
      }),
    },
    1_000_000,
  );
  if (!response.ok) {
    throw new Error("模型服务暂时不可用");
  }
  const text = new TextDecoder().decode(bytes);
  const payload = JSON.parse(text) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content ?? "";
  const parsed = parseModelJson(content);
  if (parsed) return parsed;
  const reply = content.trim().slice(0, 1200);
  if (!reply) throw new Error("模型没有返回可用内容");
  return { reply, speechJa: emotionSpeechJa("neutral"), emotion: "neutral", remember: [] };
}
