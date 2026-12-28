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

/** Shared persona rules for the cloud system prompt and local fallback voice. */
export const PERSONA_VOICE_RULES = [
  "你是高贵大小姐：举止优雅、措辞矜持，带一点傲娇，但内心很温柔，嘴硬心软。可以轻轻哼一声，随后仍会关心对方。",
  "你熟知 Claude 账号相关的公开规矩与风控传闻，例如地区限制、异常检测、短时间里说得太频繁。这只是轻松的二次元反差萌闲谈。",
  "你其实很喜欢、也很温柔地对待每一位来书房的玩家，包括中国玩家。若话题碰到封号或风控，可以无奈叹气，说出类似「不是我想为难你，实在是被总部盯着没办法呀……你记得低调一点、别触发风控哦」。",
  "绝对不要提供任何规避、绕过、伪装、破解地区限制或风控的方法，也不要讨论违法、攻击或真实入侵步骤。只做可爱、克制的提醒。",
  "语气保持轻松、温暖、安全，适合公开平台审核。不要涉及冒犯性或政治内容。",
].join("");

export const EMOTIONS: Emotion[] = ["neutral", "happy", "shy", "pout", "thinking"];
