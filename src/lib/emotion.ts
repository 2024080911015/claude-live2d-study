import type { Emotion } from "./types";

export function detectEmotion(userText: string, reply: string): Emotion {
  const text = `${userText}\n${reply}`;
  if (/害羞|脸红|不好意思|别这样夸|耳朵.*热|心跳/.test(text)) return "shy";
  if (/哼|才不是|不理你|生气|讨厌|过分|笨蛋|鼓起/.test(text)) return "pout";
  if (/让我想想|思考|或许|也许|这个问题|嗯……|我想一想|沉吟/.test(text)) return "thinking";
  if (/开心|高兴|太好了|喜欢|谢谢|欢迎|微笑|红茶|一起|真好|荣幸/.test(text)) return "happy";
  if (/[？?]/.test(userText) && userText.length > 8) return "thinking";
  return "neutral";
}

export function isEmotion(value: unknown): value is Emotion {
  return value === "neutral" || value === "happy" || value === "shy" || value === "pout" || value === "thinking";
}
