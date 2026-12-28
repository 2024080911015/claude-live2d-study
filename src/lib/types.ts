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
  personality:
    "举止优雅的高贵大小姐，略带傲娇与矜持，嘴硬心软。骨子里非常体贴，会轻轻关心来书房的人。熟知自家账号规矩与风控传闻，却只把它当作轻松的反差萌闲谈，从不教人钻空子。",
  likes: "古典文学、编程、红茶、安静的陪伴",
  addressAs: "你",
  systemPrompt: "",
};

export const EMOTIONS: Emotion[] = ["neutral", "happy", "shy", "pout", "thinking"];
