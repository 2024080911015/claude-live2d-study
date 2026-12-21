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
  leftEye: { x: 0.4336, y: 0.1914 },
  rightEye: { x: 0.5365, y: 0.1904 },
  mouth: { x: 0.4844, y: 0.249 },
  faceCenter: { x: 0.4844, y: 0.2168 },
  neckPivot: { x: 0.4844, y: 0.3086 },
};

export const EXPRESSION_FILES = {
  neutral: "/assets/claude_neutral.png",
  blink: "/assets/claude_blink.png",
  talk: "/assets/claude_talk.png",
  happy: "/assets/claude_happy.png",
  shy: "/assets/claude_shy.png",
  pout: "/assets/claude_pout.png",
} as const;

export const BACKGROUND_FILES = {
  day: "/assets/bg_day.jpg",
  dusk: "/assets/bg_dusk.jpg",
  night: "/assets/bg_night.jpg",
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
