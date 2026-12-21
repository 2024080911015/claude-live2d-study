export type Tuning = {
  scale: number;
  offsetX: number;
  offsetY: number;
  gaze: number;
  mouth: number;
  head: number;
  blink: number;
  breath: number;
};

export const DEFAULT_TUNING: Tuning = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  gaze: 1,
  mouth: 1,
  head: 1,
  blink: 1,
  breath: 1,
};

export const TUNING_KEY = "claude-companion-tuning";

export function loadTuning(): Tuning {
  if (typeof window === "undefined") return { ...DEFAULT_TUNING };
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (!raw) return { ...DEFAULT_TUNING };
    const parsed = JSON.parse(raw) as Partial<Tuning>;
    return { ...DEFAULT_TUNING, ...parsed };
  } catch {
    return { ...DEFAULT_TUNING };
  }
}

export function saveTuning(tuning: Tuning) {
  localStorage.setItem(TUNING_KEY, JSON.stringify(tuning));
}
