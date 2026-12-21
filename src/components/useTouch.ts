import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Gesture } from "@/lib/interactionContext";
import type { LiveStage } from "./Live2DSample";
import type { Emotion } from "@/lib/types";

type TouchStage = LiveStage;
export type Zone = NonNullable<ReturnType<LiveStage["hitTest"]>>;

type Line = { zh: string; ja: string; emotion: Emotion };
const lines: Record<Gesture, Line[]> = {
  pat: [
    { zh: "嗯？再拍一下嘛。", ja: "ん、もう一回。", emotion: "happy" },
    { zh: "头发要翘起来啦。", ja: "髪、はねちゃうよ。", emotion: "shy" },
    { zh: "嘻，够得着吗？", ja: "ふふっ、届く？", emotion: "happy" },
  ],
  stroke: [
    { zh: "这样好舒服呀……", ja: "あ、気持ちいい……", emotion: "happy" },
    { zh: "唔，有点想睡了。", ja: "眠くなってきちゃった。", emotion: "shy" },
    { zh: "手心好暖。", ja: "手、あったかいね。", emotion: "happy" },
  ],
  pinch: [
    { zh: "唔，轻一点嘛！", ja: "もう、そっとね。", emotion: "pout" },
    { zh: "脸都捏红啦……", ja: "ほっぺが赤くなっちゃう。", emotion: "shy" },
    { zh: "我才不是糯米团子。", ja: "お餅じゃないもん。", emotion: "pout" },
  ],
  shoulder: [
    { zh: "嗯，我在听。", ja: "うん、聞いてるよ。", emotion: "happy" },
    { zh: "吓了我一跳！", ja: "びっくりした！", emotion: "shy" },
    { zh: "要一起看书吗？", ja: "一緒に読む？", emotion: "happy" },
  ],
};

type Press = {
  stage: TouchStage;
  zone: Zone;
  gesture: Gesture;
  pointerId?: number;
  startX: number;
  startY: number;
  line: Line;
  timer?: number;
};

export function useTouch(
  getStage: () => TouchStage | null,
  onSpeak: (ja: string, emotion: Emotion) => void,
  enabled: boolean,
  live2d: boolean,
) {
  const [reaction, setReaction] = useState<(Line & { zone: Zone; gesture: Gesture }) | null>(null);
  const current = useRef<Press | null>(null);
  const reset = useRef<number>(undefined);
  const recent = useRef<{ gesture: Gesture; time: number } | null>(null);
  const next = useRef({ pat: 0, stroke: 0, pinch: 0, shoulder: 0 });
  const lastVoice = useRef(-Infinity);

  const cancel = useCallback(() => {
    const press = current.current;
    current.current = null;
    clearTimeout(press?.timer);
    clearTimeout(reset.current);
    press?.stage.setTouch(null);
    setReaction(null);
  }, []);

  useEffect(() => {
    const onHide = () => { if (document.hidden) cancel(); };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", onHide);
      cancel();
    };
  }, [cancel, enabled, live2d]);

  function show(press: Press, gesture: Gesture) {
    const choices = lines[gesture];
    press.line = choices[next.current[gesture]++ % choices.length];
    press.gesture = gesture;
    setReaction({ ...press.line, gesture, zone: press.zone });
  }

  function release(press: Press) {
    if (press !== current.current) return;
    current.current = null;
    clearTimeout(press.timer);
    press.stage.setTouch(null);
    recent.current = { gesture: press.gesture, time: Date.now() };
    reset.current = window.setTimeout(() => setReaction(null), 2400);
    const now = performance.now();
    if (now - lastVoice.current > 4500) {
      lastVoice.current = now;
      onSpeak(press.line.ja, press.line.emotion);
    }
  }

  function start(stage: TouchStage, zone: Zone, event?: ReactPointerEvent) {
    const gesture = zone === "head" ? "pat" : zone === "shoulder" ? "shoulder" : "pinch";
    clearTimeout(reset.current);
    const press: Press = {
      stage, zone, gesture, pointerId: event?.pointerId,
      startX: event?.clientX ?? 0, startY: event?.clientY ?? 0, line: lines[gesture][0],
    };
    current.current = press;
    stage.setTouch(zone);
    show(press, gesture);
    if (!event) {
      if (gesture === "pinch") stage.setTouch(zone, (zone === "leftCheek" ? -1 : 1) * stage.headSize * 0.18, -3);
      press.timer = window.setTimeout(() => release(press), gesture === "pinch" ? 480 : 270);
    } else if (zone === "head") {
      press.timer = window.setTimeout(() => show(press, "stroke"), 520);
    }
  }

  function point(event: ReactPointerEvent) {
    const canvas = event.target;
    const stage = getStage();
    if (!enabled || !stage || !(canvas instanceof HTMLCanvasElement)) return;
    const rect = canvas.getBoundingClientRect();
    const zone = stage.hitTest(event.clientX - rect.left, event.clientY - rect.top);
    canvas.style.cursor = zone ? (zone.endsWith("Cheek") ? "grab" : "pointer") : "";
    if (zone) return { stage, zone, canvas };
  }

  const handlers = {
    onPointerDown(event: ReactPointerEvent) {
      if (!event.isPrimary || event.button !== 0 || current.current) return;
      const hit = point(event);
      if (!hit) return;
      event.preventDefault();
      hit.canvas.setPointerCapture(event.pointerId);
      hit.canvas.style.cursor = "grabbing";
      start(hit.stage, hit.zone, event);
    },
    onPointerMove(event: ReactPointerEvent) {
      const press = current.current;
      if (!press) {
        if (event.pointerType === "mouse") point(event);
        return;
      }
      if (event.pointerId !== press.pointerId) return;
      const dx = event.clientX - press.startX;
      const dy = event.clientY - press.startY;
      press.stage.setTouch(press.zone, dx, dy);
      if (press.gesture === "pat" && Math.abs(dx) > Math.max(8, press.stage.headSize * 0.1)) {
        clearTimeout(press.timer);
        show(press, "stroke");
      }
    },
    onPointerUp(event: ReactPointerEvent) {
      const press = current.current;
      if (press?.pointerId !== event.pointerId || !press) return;
      release(press);
      point(event);
    },
    onPointerCancel(event: ReactPointerEvent) {
      if (current.current?.pointerId === event.pointerId) cancel();
    },
    onLostPointerCapture(event: ReactPointerEvent) {
      if (current.current?.pointerId === event.pointerId) cancel();
    },
  };

  function trigger(zone: Zone) {
    const stage = getStage();
    if (enabled && stage && !current.current) start(stage, zone);
  }

  function takeGesture() {
    const last = recent.current;
    recent.current = null;
    return last && Date.now() - last.time < 60000 ? last.gesture : undefined;
  }

  return { handlers, trigger, reaction, takeGesture, cancel };
}
