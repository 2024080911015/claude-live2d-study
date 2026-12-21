export type Emotion = "neutral" | "happy" | "shy" | "pout" | "thinking";

export type Persona = {
  name: string;
  personality: string;
  likes: string;
  addressAs: string;
  systemPrompt: string;
};

export type MemoryItem = {
  id: string;
  content: string;
  source: string;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  speechJa?: string | null;
  emotion?: Emotion | null;
  createdAt: string;
};

export const JA_VOICES = [
  { id: "ja-JP-NanamiNeural", label: "七海 Nanami（温柔自然）" },
  { id: "ja-JP-MayuNeural", label: "真夕 Mayu（柔和清亮）" },
  { id: "ja-JP-AoiNeural", label: "葵 Aoi（轻快少女）" },
] as const;

export type JaVoiceId = (typeof JA_VOICES)[number]["id"];

export const DEFAULT_PERSONA: Persona = {
  name: "克劳德 (Claude)",
  personality: "温柔知性、略带书卷气，又有一点容易害羞的古典图书馆少女。说话轻声细语，喜欢把心事藏进书页与红茶的香气里。",
  likes: "古典文学、编程、红茶",
  addressAs: "你",
  systemPrompt: "",
};

export const EMOTIONS: Emotion[] = ["neutral", "happy", "shy", "pout", "thinking"];
