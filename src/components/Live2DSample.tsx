"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

type Live2DModelLike = {
  width: number;
  height: number;
  x: number;
  y: number;
  scale: { set: (value: number) => void };
  anchor: { set: (x: number, y: number) => void };
  internalModel?: { coreModel?: { setParameterValueById?: (id: string, value: number) => void } };
  destroy?: () => void;
};

type PixiApp = {
  stage: { addChild: (child: unknown) => void };
  renderer: { resize: (w: number, h: number) => void };
  destroy: (removeView?: boolean, options?: { children?: boolean }) => void;
};

declare global {
  interface Window {
    PIXI?: {
      Application: new (options: Record<string, unknown>) => PixiApp;
      live2d?: { Live2DModel: { from: (url: string) => Promise<Live2DModelLike> } };
    };
    Live2DCubismCore?: unknown;
  }
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`无法加载 ${src}`));
    document.body.appendChild(script);
  });
}

export function Live2DSample({ mouthRef }: { mouthRef: RefObject<number> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modelRef = useRef<Live2DModelLike | null>(null);
  const [status, setStatus] = useState("正在载入免费 Live2D 示例…");

  useEffect(() => {
    let disposed = false;
    let app: PixiApp | null = null;
    const canvas = canvasRef.current;
    if (!canvas) return;

    (async () => {
      try {
        await loadScript("https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js");
        await loadScript("https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js");
        await loadScript("https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js");
        if (disposed || !window.PIXI?.live2d) throw new Error("Live2D 运行库未能就绪");
        app = new window.PIXI.Application({
          view: canvas,
          backgroundAlpha: 0,
          antialias: true,
          resizeTo: canvas.parentElement ?? window,
        });
        const model = await window.PIXI.live2d.Live2DModel.from(
          "https://cdn.jsdelivr.net/gh/guansss/pixi-live2d-display@0.4.0/test/assets/haru/haru_greeter_t03.model3.json",
        );
        if (disposed) {
          model.destroy?.();
          return;
        }
        modelRef.current = model;
        const fit = () => {
          const parent = canvas.parentElement;
          const width = parent?.clientWidth ?? window.innerWidth;
          const height = parent?.clientHeight ?? window.innerHeight;
          const scale = Math.min((width * 0.42) / model.width, (height * 0.86) / model.height);
          model.scale.set(scale);
          model.anchor.set(0.5, 0.5);
          model.x = width * 0.5;
          model.y = height * 0.52;
        };
        fit();
        app.stage.addChild(model);
        setStatus("Live2D 示例：Haru（官方免费样本，仅供预览）");
        window.addEventListener("resize", fit);
        return () => window.removeEventListener("resize", fit);
      } catch {
        if (!disposed) setStatus("示例模型暂时无法载入，可切回克劳德的 2.5D 舞台。");
      }
    })();

    return () => {
      disposed = true;
      modelRef.current?.destroy?.();
      app?.destroy(false, { children: true });
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      modelRef.current?.internalModel?.coreModel?.setParameterValueById?.("ParamMouthOpenY", mouthRef.current ?? 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mouthRef]);

  return (
    <div className="live2d-layer">
      <canvas ref={canvasRef} className="live2d-canvas" />
      <p className="live2d-note">{status}</p>
    </div>
  );
}
