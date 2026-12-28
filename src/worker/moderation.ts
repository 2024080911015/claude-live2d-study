import type { Env } from "./env";
import { checkCompliance, parseExtraKeywords } from "../lib/compliance";
import {
  COMPLIANCE_REFUSAL_JA,
  COMPLIANCE_REFUSAL_ZH,
  INPUT_REFUSAL_JA,
  INPUT_REFUSAL_ZH,
  OUTPUT_FALLBACK_JA,
  OUTPUT_FALLBACK_ZH,
} from "../lib/safetyCopy";
import { normalizeChatBase, safeFetch } from "./safeFetch";
import type { LlmConfig, LlmTransport } from "./llm";

export type ModerationVerdict = {
  allowed: boolean;
  reason: string;
};

const MAX_INPUT_CHARS = 2000;
const MAX_OUTPUT_CHARS = 2400;

export function localSafetyCheck(text: string, kind: "input" | "output", extraKeywords: string[] = []): ModerationVerdict {
  const trimmed = text.trim();
  if (!trimmed) return { allowed: false, reason: "empty" };
  const limit = kind === "input" ? MAX_INPUT_CHARS : MAX_OUTPUT_CHARS;
  if (trimmed.length > limit) return { allowed: false, reason: "too_long" };
  const compliance = checkCompliance(trimmed, extraKeywords);
  if (!compliance.allowed) return { allowed: false, reason: compliance.reason };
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
  const local = localSafetyCheck(input.text, input.kind, parseExtraKeywords(input.env.EXTRA_BLOCKED_KEYWORDS));
  if (!local.allowed) return local;
  if (!input.config) return local;
  return openaiModerate(input.text, input.config, input.env, input.transport);
}

export function refusalPayload(compliance = false) {
  return {
    reply: compliance ? COMPLIANCE_REFUSAL_ZH : INPUT_REFUSAL_ZH,
    speech_ja: compliance ? COMPLIANCE_REFUSAL_JA : INPUT_REFUSAL_JA,
    emotion: "shy" as const,
    source: "fallback" as const,
    notice: "",
    moderated: true,
  };
}

export function safeOutputFallback(compliance = false) {
  return {
    reply: compliance ? COMPLIANCE_REFUSAL_ZH : OUTPUT_FALLBACK_ZH,
    speechJa: compliance ? COMPLIANCE_REFUSAL_JA : OUTPUT_FALLBACK_JA,
    emotion: "shy" as const,
  };
}

export function isComplianceReason(reason: string): boolean {
  return reason === "blocklist" || reason === "extra_blocklist" || reason === "evasion";
}
