import type { Cubism4InternalModel, Live2DModel } from "pixi-live2d-display/cubism4";
import { ClaudePose, clamp } from "./pose";
import type { ClaudeStage } from "./renderer";
import type { Emotion } from "./types";
import type { Tuning } from "./tuning";

export type LiveStage = Pick<ClaudeStage, "headAnchor" | "headSize" | "hitTest" | "setTouch">;

// Keep the proprietary Core on Live2D's official host. The other libraries
// are version-locked npm dependencies, loaded only on entering this view.
let coreReady: Promise<void> | undefined;
export function loadCubismCore() {
  if ("Live2DCubismCore" in window) return Promise.resolve();
  return (coreReady ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js";
    script.async = true;
    script.referrerPolicy = "no-referrer";
    const timer = window.setTimeout(fail, 20000);
    script.onload = () => {
      clearTimeout(timer);
      if ("Live2DCubismCore" in window) resolve();
      else fail();
    };
    function fail() {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      coreReady = undefined;
      reject(new Error("Cubism Core 加载失败"));
    }
    script.onerror = fail;
    document.head.appendChild(script);
  }));
}

const smooth = (x: number, target: number, rate: number, dt: number) =>
  x + (target - x) * (1 - Math.exp(-rate * dt));

/** Keep the neutral framing fixed, but follow the animated Cubism hit mesh. */
function readHead(rig: Cubism4InternalModel) {
  const area = rig.hitAreas.Head ?? rig.hitAreas.Face;
  const rect = area && rig.getDrawableBounds(area.index);
  if (!rect?.width || !rect.height) {
    return { x: rig.width * 0.5, y: rig.height * 0.19, size: rig.height * 0.14 };
  }
  const { a, d, tx, ty } = rig.localTransform;
  // Head commonly covers the entire hair silhouette. Face is a tighter mesh.
  const hair = area === rig.hitAreas.Head;
  return {
    x: (rect.x + rect.width * 0.5) * a + tx,
    y: (rect.y + rect.height * (hair ? 0.78 : 0.6)) * d + ty,
    size: rect.width * a * (hair ? 0.55 : 0.85),
  };
}

export function animateLiveModel(
  model: Live2DModel<Cubism4InternalModel>,
  canvas: HTMLCanvasElement,
  controls: { tuning: Tuning; emotion: Emotion; mouthRef: { current: number } },
) {
  const rig = model.internalModel;
  const rest = readHead(rig);
  const core = rig.coreModel;
  const lipIds = rig.settings.getLipSyncParameters();
  const lips = lipIds?.length ? lipIds : ["ParamMouthOpenY"];
  const pose = new ClaudePose();
  const pointer = { x: 0, y: 0 };
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let p: ReturnType<ClaudePose["update"]>;
  let smile = 0, blush = 0, mouth = 0;
  const stage: LiveStage = {
    headAnchor: { x: 0, y: 0 },
    headSize: 0,
    hitTest(x, y) {
      if (!this.headSize) return null;
      const u = (x - this.headAnchor.x) / this.headSize;
      const v = (y - this.headAnchor.y) / this.headSize;
      if (v < -0.27 && (u / 0.59) ** 2 + ((v + 0.54) / 0.65) ** 2 < 1) return "head";
      if ((u / 0.55) ** 2 + (v / 0.38) ** 2 < 1) return u < 0 ? "leftCheek" : "rightCheek";
      if (((Math.abs(u) - 0.59) / 0.33) ** 2 + ((v - 0.77) / 0.3) ** 2 < 1) return "shoulder";
      return null;
    },
    setTouch(zone, moveX = 0, moveY = 0) {
      const distance = Math.max(24, stage.headSize * 0.42);
      pose.touch(zone, moveX / distance, moveY / distance);
    },
  };

  const gaze = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    const box = canvas.getBoundingClientRect();
    pointer.x = clamp((event.clientX - box.left - stage.headAnchor.x) / (box.width * 0.45));
    pointer.y = clamp((event.clientY - box.top - stage.headAnchor.y) / (box.height * 0.5));
  };
  const reset = () => { pointer.x = pointer.y = 0; };
  canvas.addEventListener("pointermove", gaze);
  canvas.addEventListener("pointerdown", gaze);
  canvas.addEventListener("pointerleave", reset);
  canvas.addEventListener("pointercancel", reset);
  window.addEventListener("blur", reset);

  // The SDK restores its parameter snapshot after each render. Apply layers
  // after motion + physics and before model.update(), including audio lip sync.
  const animate = () => {
    const { pat, left, right, shrug, dragX } = p;
    const pinch = left + right;
    core.addParameterValueById("ParamEyeBallX", p.eyeX * 0.65);
    core.addParameterValueById("ParamEyeBallY", -p.eyeY * 0.65);
    core.addParameterValueById("ParamAngleY", -p.offsetY * 850);
    core.addParameterValueById("ParamAngleX", p.yaw * 15 + dragX * 11 - (right - left) * 8);
    core.addParameterValueById("ParamAngleZ", -p.roll * 140);
    core.addParameterValueById("ParamBodyAngleZ", (right - left) * 3 + dragX * 4);
    core.addParameterValueById("ParamShoulderY", shrug * 0.7);
    core.addParameterValueById("ParamBreath", p.breath * 0.25);
    core.setParameterValueById("ParamEyeLOpen", 0, clamp(pat + right * 0.85 + left * 0.35, 0, 1));
    core.setParameterValueById("ParamEyeROpen", 0, clamp(pat + left * 0.85 + right * 0.35, 0, 1));
    core.addParameterValueById("ParamEyeLSmile", pat);
    core.addParameterValueById("ParamEyeRSmile", pat);
    core.addParameterValueById("ParamMouthForm", smile + pat * 0.75 - pinch * 0.7);
    core.addParameterValueById("ParamCheek", blush + pinch);
    core.addParameterValueById("ParamTere", blush + pinch);
    for (const id of lips) core.setParameterValueById(id, Math.min(1, mouth + shrug * 0.25));
  };
  rig.on("beforeModelUpdate", animate);
  return {
    stage,
    update(dt: number, w: number, h: number) {
      const { tuning, emotion, mouthRef } = controls;
      p = pose.update(dt, performance.now() / 1000, pointer, tuning, emotion, reduced.matches);
      smile = smooth(smile, emotion === "happy" ? 0.75 : emotion === "pout" ? -0.8 : 0, 7, dt);
      blush = smooth(blush, emotion === "shy" ? 0.9 : 0, 6, dt);
      mouth = smooth(mouth, mouthRef.current * tuning.mouth, 20, dt);
      rig.eyeBlink?.setBlinkingInterval(4 / Math.max(0.35, tuning.blink));
      const mobile = w < 760 && h > w;
      const size = Math.min(w * 0.225, h * 0.13) * tuning.scale;
      const scale = size / rest.size;
      const cx = w * (0.5 + tuning.offsetX * 0.25);
      const cy = Math.max((mobile ? 60 : 82) + size * 1.2, h * (0.32 + tuning.offsetY * 0.15));
      model.scale.set(scale);
      model.position.set(cx - rest.x * scale, cy - rest.y * scale);
      model.update(dt * 1000);
      const head = readHead(rig);
      stage.headAnchor.x = model.x + head.x * scale;
      stage.headAnchor.y = model.y + head.y * scale;
      stage.headSize = head.size * scale;
    },
    dispose() {
      rig.off("beforeModelUpdate", animate);
      canvas.removeEventListener("pointermove", gaze);
      canvas.removeEventListener("pointerdown", gaze);
      canvas.removeEventListener("pointerleave", reset);
      canvas.removeEventListener("pointercancel", reset);
      window.removeEventListener("blur", reset);
    },
  };
}
