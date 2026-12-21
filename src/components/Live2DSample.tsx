/// <reference types="vite/client" />
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Renderer } from "@pixi/core";
import type { Cubism4InternalModel, Live2DModel } from "pixi-live2d-display/cubism4";
import { animateLiveModel, loadCubismCore, type LiveStage } from "@/lib/live2d";
import { BACKGROUND_FILES, type TimeOfDay } from "@/lib/rigMeta";
import type { Tuning } from "@/lib/tuning";
import type { Emotion } from "@/lib/types";

export type { LiveStage };

const CUSTOM_MODEL = import.meta.env.VITE_LIVE2D_MODEL?.trim();
const SAMPLE = "https://cdn.jsdelivr.net/gh/guansss/pixi-live2d-display@0.4.0/test/assets/haru/haru_greeter_t03.model3.json";

type Props = {
  mouthRef: RefObject<number>;
  stageRef: RefObject<LiveStage | null>;
  emotion: Emotion;
  tuning: Tuning;
  timeOfDay: TimeOfDay;
  onClose: () => void;
};

export function Live2DSample({
  mouthRef, stageRef, emotion, tuning, timeOfDay, onClose,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef({ mouthRef, emotion, tuning });
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    Object.assign(controls.current, { mouthRef, emotion, tuning });
  }, [mouthRef, emotion, tuning]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let stopped = false;
    let raf = 0;
    let renderer: Renderer | undefined;
    let model: Live2DModel<Cubism4InternalModel> | undefined;
    let rig: ReturnType<typeof animateLiveModel> | undefined;
    setState("loading");

    function stop() {
      stopped = true;
      clearTimeout(timeout);
      cancelAnimationFrame(raf);
      stageRef.current = null;
      rig?.dispose();
      model?.destroy({ children: true, texture: true, baseTexture: true });
      renderer?.destroy(false);
    }
    function fail() {
      if (stopped) return;
      stop();
      setState("error");
    }
    const timeout = window.setTimeout(fail, 45000);

    async function start(view: HTMLCanvasElement) {
      // The Cubism plugin checks for window.Live2DCubismCore at import time.
      await loadCubismCore();
      if (stopped) return;
      const [{ Renderer }, { Live2DModel }] = await Promise.all([
        import("@pixi/core"), import("pixi-live2d-display/cubism4"),
      ]);
      if (stopped) return;
      const loaded = await Live2DModel.from(CUSTOM_MODEL || SAMPLE, {
        autoUpdate: false, autoInteract: false,
      }) as Live2DModel<Cubism4InternalModel>;
      if (stopped) {
        loaded.destroy();
        return;
      }
      model = loaded;
      renderer = new Renderer({
        view, backgroundAlpha: 0, antialias: true, resolution: Math.min(window.devicePixelRatio || 1, 1.5),
      });
      rig = animateLiveModel(loaded, view, controls.current);
      let last = performance.now();
      let width = 0, height = 0;
      const draw = (now: number) => {
        if (stopped || !renderer || !rig) return;
        try {
          if (width !== view.clientWidth || height !== view.clientHeight) {
            width = Math.max(1, view.clientWidth);
            height = Math.max(1, view.clientHeight);
            renderer.resize(width, height);
          }
          rig.update(Math.min(0.05, Math.max(0.001, (now - last) / 1000)), width, height);
          last = now;
          renderer.render(loaded);
          raf = requestAnimationFrame(draw);
        } catch {
          fail();
        }
      };
      draw(last);
      if (stopped) return;
      clearTimeout(timeout);
      stageRef.current = rig.stage;
      setState("ready");
    }
    void start(canvas).catch(fail);
    return () => { if (!stopped) stop(); };
  }, [attempt, stageRef]);

  return (
    <div className="live2d-layer" style={{ background: `center / cover url("${BACKGROUND_FILES[timeOfDay]}")` }}>
      <canvas key={attempt} ref={canvasRef} className="live2d-canvas" aria-label="Live2D 互动舞台，可拍头、捏脸或拍肩" />
      {state === "ready" ? (
        <span className="live2d-note" style={{ left: "clamp(18px, 3vw, 56px)", top: "clamp(72px, 10vw, 94px)", pointerEvents: "none" }}>
          {CUSTOM_MODEL ? "Live2D" : "Haru · Live2D 示例"}
        </span>
      ) : (
        <div className="live2d-note" role="status" style={{
          top: "38%", left: "50%", transform: "translate(-50%, -50%)",
          width: "max-content", maxWidth: "90%", textAlign: "center", borderRadius: 18, padding: "14px 20px",
        }}>
          <p style={{ margin: "0 0 10px" }}>
            {state === "loading" ? "正在载入 Live2D 模型…" : "Live2D 加载失败，请检查网络或模型文件。"}
          </p>
          {state === "error" && <button type="button" style={{ marginRight: 8 }} onClick={() => setAttempt((n) => n + 1)}>重试</button>}
          <button type="button" onClick={onClose}>返回克劳德舞台</button>
        </div>
      )}
    </div>
  );
}
