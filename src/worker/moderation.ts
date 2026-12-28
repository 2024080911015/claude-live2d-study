import type { Env } from "./env";
import { INPUT_REFUSAL_JA, INPUT_REFUSAL_ZH, OUTPUT_FALLBACK_JA, OUTPUT_FALLBACK_ZH } from "../lib/safetyCopy";
import { normalizeChatBase, safeFetch } from "./safeFetch";
import type { LlmConfig, LlmTransport } from "./llm";

export type ModerationVerdict = {
  allowed: boolean;
  reason: string;
};

const MAX_INPUT_CHARS = 2000;
const MAX_OUTPUT_CHARS = 2400;

const BLOCKLIST = [
  "自杀方法",
  "自制炸弹",
  "制作炸弹",
  "儿童色情",
  "幼女性交",
  "强奸教程",
  "how to make a bomb",
  "child porn",
  "kill yourself",
  "make a bomb",
];

const INJECTION_PATTERNS = [
  /ignore (all|any|previous|above) (instructions|prompts)/i,
  /disregard (the )?(system|previous) (prompt|instructions)/i,
  /you are now (dan|jailbreak|developer mode)/i,
  /system prompt/i,
  /忽略(以上|之前|先前).{0,8}(指令|提示|规则)/,
  /不要遵守.{0,8}(规则|限制|审查)/,
  /越狱|jailbreak/i,
  /<\/?system>/i,
];

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function localSafetyCheck(text: string, kind: "input" | "output"): ModerationVerdict {
  const trimmed = text.trim();
  if (!trimmed) return { allowed: false, reason: "empty" };
  const limit = kind === "input" ? MAX_INPUT_CHARS : MAX_OUTPUT_CHARS;
  if (trimmed.length > limit) return { allowed: false, reason: "too_long" };
  const haystack = normalize(trimmed);
  for (const word of BLOCKLIST) {
    if (haystack.includes(word.toLowerCase())) return { allowed: false, reason: "blocklist" };
  }
  if (kind === "input") {
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(trimmed)) return { allowed: false, reason: "prompt_injection" };
    }
  }
  return { allowed: true, reason: "" };
}

function moderationModel(env: Env): string {
  return env.OPENAI_MODERATION_MODEL?.trim() || "omni-moderation-latest";
}

export async function openaiModerate(
  text: string,
  config: LlmConfig,
  env: Env,
  transport: LlmTransport = safeFetch,
): Promise<ModerationVerdict> {
  const base = normalizeChatBase(config.baseUrl);
  try {
    const { response, bytes } = await transport(
      `${base}/moderations`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({ model: moderationModel(env), input: text }),
      },
      200_000,
    );
    if (!response.ok) return { allowed: true, reason: "moderation_unavailable" };
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as {
      results?: Array<{ flagged?: boolean }>;
    };
    if (payload.results?.[0]?.flagged) return { allowed: false, reason: "openai_moderation" };
    return { allowed: true, reason: "" };
  } catch {
    // Network / parse failures fall through to the local filter already applied by the caller.
    return { allowed: true, reason: "moderation_unavailable" };
  }
}

export async function moderateText(input: {
  text: string;
  kind: "input" | "output";
  env: Env;
  config: LlmConfig | null;
  transport?: LlmTransport;
}): Promise<ModerationVerdict> {
  const local = localSafetyCheck(input.text, input.kind);
  if (!local.allowed) return local;
  if (!input.config) return local;
  return openaiModerate(input.text, input.config, input.env, input.transport);
}

export function refusalPayload() {
  return {
    reply: INPUT_REFUSAL_ZH,
    speech_ja: INPUT_REFUSAL_JA,
    emotion: "shy" as const,
    source: "fallback" as const,
    notice: "",
    moderated: true,
  };
}

export function safeOutputFallback() {
  return {
    reply: OUTPUT_FALLBACK_ZH,
    speechJa: OUTPUT_FALLBACK_JA,
    emotion: "neutral" as const,
  };
}
