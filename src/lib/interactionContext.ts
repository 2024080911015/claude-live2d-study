const gestures = {
  pat: "轻轻拍了拍你的头",
  stroke: "顺着你的头发摸了摸",
  pinch: "轻轻捏了捏你的脸颊",
  shoulder: "拍了拍你的肩膀",
};

export type Gesture = keyof typeof gestures;

export function parseGesture(value: unknown): Gesture | undefined {
  return typeof value === "string" && Object.hasOwn(gestures, value) ? value as Gesture : undefined;
}

export function gestureContext(gesture: Gesture): string {
  return `用户在这句话之前刚${gestures[gesture]}。如果这句话在问刚才的动作或你的感受，用第一人称自然回应。谈到其他话题时忽略这个动作。本轮 remember 返回空数组。`;
}
