import type { Emotion } from "./types";
import type { TimeOfDay } from "./rigMeta";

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
  time: TimeOfDay = "day";
  emotion: Emotion = "neutral";

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建粒子画布");
    this.canvas = canvas;
    this.ctx = ctx;
  }

  burst(kind: "heart" | "star", x: number, y: number) {
    for (let i = 0; i < 16; i += 1) {
      this.particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 70,
        vy: -30 - Math.random() * 50,
        life: 0,
        max: 1.4 + Math.random() * 0.8,
        size: 8 + Math.random() * 8,
        kind,
        hue: kind === "heart" ? 350 : 42,
      });
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.frame(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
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

  private frame(dt: number) {
    const canvas = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    if (this.particles.length < 70) this.spawnAmbient();
    if (this.emotion === "happy" && Math.random() < 0.08) {
      this.burst(Math.random() < 0.5 ? "heart" : "star", canvas.clientWidth * 0.5, canvas.clientHeight * 0.42);
    }

    this.particles = this.particles.filter((p) => p.life < p.max);
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const alpha = Math.max(0, 1 - p.life / p.max);
      if (p.kind === "heart") {
        ctx.fillStyle = `rgba(232, 120, 140, ${alpha})`;
        ctx.font = `${p.size + 6}px serif`;
        ctx.fillText("♥", p.x, p.y);
      } else if (p.kind === "star") {
        ctx.fillStyle = `rgba(242, 196, 110, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.25, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "glow") {
        const gradient = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
        gradient.addColorStop(0, `rgba(255, 176, 92, ${0.16 * alpha})`);
        gradient.addColorStop(1, "rgba(255, 176, 92, 0)");
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const flicker = p.kind === "firefly" ? 0.45 + Math.sin(p.life * 8) * 0.35 : 0.35;
        ctx.fillStyle =
          p.kind === "firefly"
            ? `rgba(255, 214, 130, ${flicker * alpha})`
            : `rgba(255, 236, 200, ${0.28 * alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
