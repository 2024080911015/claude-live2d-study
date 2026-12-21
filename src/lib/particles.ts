import type { Emotion } from "./types";
import type { TimeOfDay } from "./rigMeta";
import { renderPixelRatio } from "./renderer";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  kind: "dust" | "glow" | "firefly" | "heart" | "star";
  hue: number;
};

export class ParticleField {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private raf = 0;
  private running = false;
  private paused = false;
  private sprites: Partial<Record<Particle["kind"], HTMLCanvasElement>> = {};
  private lastHappyBurst = 0;
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  private loop: FrameRequestCallback = () => undefined;
  private onVisibility = () => {
    if (document.hidden) {
      this.paused = true;
      cancelAnimationFrame(this.raf);
    } else if (this.paused) {
      this.paused = false;
      this.lastTime = performance.now();
      if (this.running) this.raf = requestAnimationFrame(this.loop);
    }
  };
  private lastTime = 0;
  time: TimeOfDay = "day";
  emotion: Emotion = "neutral";
  // Where happy hearts/stars appear; set beside the head so they never cover the face.
  happyOrigin: { x: number; y: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建粒子画布");
    this.canvas = canvas;
    this.ctx = ctx;
  }

  burst(kind: "heart" | "star", x: number, y: number) {
    if (this.reduced.matches) return;
    this.lastHappyBurst = performance.now();
    const count = Math.min(6, 110 - this.particles.length);
    for (let i = 0; i < count; i += 1) {
      this.particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 92,
        vy: -30 - Math.random() * 50,
        life: 0,
        max: 0.9 + Math.random() * 0.8,
        size: 8 + Math.random() * 8,
        kind,
        hue: kind === "heart" ? 350 : 42,
      });
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.loop = (now: number) => {
      if (!this.running || this.paused) return;
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this.frame(dt, now);
      this.raf = requestAnimationFrame(this.loop);
    };
    document.addEventListener("visibilitychange", this.onVisibility);
    this.paused = document.hidden;
    if (!this.paused) this.raf = requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    this.paused = false;
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  /**
   * Each particle look is pre-rendered once into a small sprite (white, tinted at draw time via
   * globalAlpha only for soft glows we bake coloured sprites). Drawing sprites avoids per-frame
   * radial-gradient creation and per-glyph fillText.
   */
  private sprite(kind: Particle["kind"], size: number) {
    const cached = this.sprites[kind];
    if (cached) return cached;
    const px = kind === "glow" ? 64 : 48;
    const c = document.createElement("canvas");
    c.width = px;
    c.height = px;
    const g = c.getContext("2d")!;
    const mid = px / 2;
    if (kind === "glow") {
      const gradient = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
      gradient.addColorStop(0, "rgba(255, 176, 92, 1)");
      gradient.addColorStop(1, "rgba(255, 176, 92, 0)");
      g.fillStyle = gradient;
      g.fillRect(0, 0, px, px);
    } else if (kind === "heart") {
      g.fillStyle = "rgba(232, 120, 140, 1)";
      g.font = `${px * 0.8}px serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("♥", mid, mid * 1.08);
    } else if (kind === "firefly") {
      const gradient = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
      gradient.addColorStop(0, "rgba(255, 214, 130, 1)");
      gradient.addColorStop(0.35, "rgba(255, 214, 130, 0.55)");
      gradient.addColorStop(1, "rgba(255, 214, 130, 0)");
      g.fillStyle = gradient;
      g.fillRect(0, 0, px, px);
    } else {
      const gradient = g.createRadialGradient(mid, mid, 0, mid, mid, mid);
      const colour = kind === "star" ? "242, 196, 110" : "255, 236, 200";
      gradient.addColorStop(0, `rgba(${colour}, 1)`);
      gradient.addColorStop(0.5, `rgba(${colour}, 0.85)`);
      gradient.addColorStop(1, `rgba(${colour}, 0)`);
      g.fillStyle = gradient;
      g.fillRect(0, 0, px, px);
    }
    void size;
    this.sprites[kind] = c;
    return c;
  }

  private spawnAmbient() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.time === "day" && Math.random() < 0.35) {
      this.particles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: 6 + Math.random() * 8,
        vy: -4 - Math.random() * 6,
        life: 0,
        max: 6 + Math.random() * 5,
        size: 1.2 + Math.random() * 1.6,
        kind: "dust",
        hue: 42,
      });
    } else if (this.time === "dusk" && Math.random() < 0.25) {
      this.particles.push({
        x: Math.random() * w,
        y: h * 0.2 + Math.random() * h * 0.6,
        vx: (Math.random() - 0.5) * 8,
        vy: -6,
        life: 0,
        max: 4,
        size: 10 + Math.random() * 16,
        kind: "glow",
        hue: 28,
      });
    } else if (this.time === "night" && Math.random() < 0.3) {
      this.particles.push({
        x: Math.random() * w,
        y: Math.random() * h * 0.7,
        vx: (Math.random() - 0.5) * 12,
        vy: (Math.random() - 0.5) * 8,
        life: 0,
        max: 5 + Math.random() * 4,
        size: 1.6 + Math.random() * 1.8,
        kind: "firefly",
        hue: 48,
      });
    }
  }

  private frame(dt: number, now: number) {
    const canvas = this.canvas;
    const dpr = renderPixelRatio();
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    if (!this.reduced.matches && this.particles.length < 55) this.spawnAmbient();

    if (this.emotion === "happy" && now - this.lastHappyBurst > 1400 && this.particles.length < 80) {
      this.lastHappyBurst = now;
      this.burst(
        Math.random() < 0.5 ? "heart" : "star",
        this.happyOrigin?.x ?? canvas.clientWidth * 0.72,
        this.happyOrigin?.y ?? canvas.clientHeight * 0.22,
      );
    }
    // Compact in place (no new array allocation per frame).
    let alive = 0;
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      if (p.life < p.max) this.particles[alive++] = p;
    }
    this.particles.length = alive;
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const a = Math.max(0, 1 - p.life / p.max);
      const sprite = this.sprite(p.kind, p.size);
      let alpha: number;
      let radius: number;
      if (p.kind === "heart") {
        alpha = a;
        radius = (p.size + 6) * 0.72;
      } else if (p.kind === "star") {
        alpha = a;
        radius = p.size * 0.45;
      } else if (p.kind === "glow") {
        alpha = 0.16 * a;
        radius = p.size;
      } else if (p.kind === "firefly") {
        const flicker = 0.45 + Math.sin(p.life * 8) * 0.35;
        alpha = flicker * a;
        radius = p.size * 2.2;
      } else {
        alpha = 0.28 * a;
        radius = p.size * 1.8;
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.drawImage(sprite, p.x - radius, p.y - radius, radius * 2, radius * 2);
    }
    ctx.globalAlpha = 1;
  }
}
