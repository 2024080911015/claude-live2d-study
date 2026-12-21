import type { Emotion } from "./types";

export type Delivery = "natural" | "soft" | "bright";
type Tone = { rate: number; pitch: number; pause: number };
const emotionTone: Record<Emotion, Tone> = {
  neutral:  { rate: 0.97, pitch:  0.00, pause: 340 },
  happy:    { rate: 1.02, pitch:  0.12, pause: 275 },
  shy:      { rate: 0.92, pitch:  0.05, pause: 420 },
  thinking: { rate: 0.94, pitch: -0.05, pause: 440 },
  pout:     { rate: 0.99, pitch:  0.07, pause: 305 },
};

export function deliveryFor(
  line: string,
  emotion: Emotion,
  options: { delivery: Delivery; rate: number; pitch: number },
) {
  const tone = emotionTone[emotion];
  const soft = options.delivery === "soft";
  const bright = options.delivery === "bright";
  const text = line.trim()
    .replace(/\*\*|__|`/g, "")
    .replace(/\s*\n+\s*/g, "。")
    .replace(/[.。]{3,}|…+/g, "…")
    .replace(/…[。、]/g, "…")
    .replace(/([。！？!?])[。！？!?、]+/g, "$1")
    .replace(/([^\d])[,，]/g, "$1、");
  const question = /[?？][」』]?$/u.test(text);
  const exclamation = /[!！][」』]?$/u.test(text);
  const rate = options.rate * tone.rate * (bright ? 1.055 : soft ? 0.95 : 1);
  const pitch = options.pitch + tone.pitch + (bright ? 0.11 : soft ? -0.08 : 0)
    + (question ? 0.045 : exclamation ? 0.06 : 0);
  const pause = (tone.pause + (bright ? -35 : soft ? 50 : 0)) / options.rate;
  return {
    text, question, soft,
    rate: Math.min(1.4, Math.max(0.6, rate)),
    pitch: Math.min(1.5, Math.max(0.6, pitch)),
    pause: Math.min(490, Math.max(230, pause)),
  };
}

// The silent mode and system fallback use the actual punctuation instead of
// running an unrelated repeating oscillator throughout the whole reply.
export function syllables(text: string, rate: number, pause: number) {
  let end = 0;
  const segments = [];
  for (const c of text) {
    const gap = /[。！？!?…]/.test(c) ? pause : /[、，,\s]/.test(c) ? 145 : 0;
    const small = /[っッゃゅょャュョんンー]/.test(c);
    const duration = gap || (small ? 70 : 113) / rate;
    const amplitude = gap ? 0 : small ? 0.24 : /[あかさたなはまやらわアカサタナハマヤラワ]/.test(c) ? 0.89 : 0.58;
    segments.push({ start: end, end: end + duration, amplitude });
    end += duration;
  }
  return segments;
}
