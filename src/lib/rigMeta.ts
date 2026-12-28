export type RigMetadata = {
  width: number;
  height: number;
  leftEye: { x: number; y: number };
  rightEye: { x: number; y: number };
  mouth: { x: number; y: number };
  faceCenter: { x: number; y: number };
  neckPivot: { x: number; y: number };
};

export const FALLBACK_RIG: RigMetadata = {
  width: 768,
  height: 1024,
  leftEye: { x: 343 / 768, y: 195 / 1024 },
  rightEye: { x: 418 / 768, y: 190 / 1024 },
  mouth: { x: 383 / 768, y: 243 / 1024 },
  faceCenter: { x: 382 / 768, y: 222 / 1024 },
  neckPivot: { x: 384 / 768, y: 307 / 1024 },
};

export const EXPRESSION_FILES = {
  neutral: "./assets/claude_neutral.webp",
  blink: "./assets/claude_blink.webp",
  talk: "./assets/claude_talk.webp",
  happy: "./assets/claude_happy.webp",
  shy: "./assets/claude_shy.webp",
  pout: "./assets/claude_pout.webp",
} as const;

export const BACKGROUND_FILES = {
  day: "./assets/bg_day.webp",
  dusk: "./assets/bg_dusk.webp",
  night: "./assets/bg_night.webp",
} as const;

export type TimeOfDay = keyof typeof BACKGROUND_FILES;
export type TimeMode = "auto" | TimeOfDay;

export function resolveTimeOfDay(mode: TimeMode, date = new Date()): TimeOfDay {
  if (mode !== "auto") return mode;
  const minutes = date.getHours() * 60 + date.getMinutes();
  if (minutes >= 6 * 60 && minutes < 17 * 60) return "day";
  if (minutes >= 17 * 60 && minutes < 19 * 60 + 30) return "dusk";
  return "night";
}
