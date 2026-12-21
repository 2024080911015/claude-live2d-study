import type { RigMetadata } from "./rigMeta";
import type { Tuning } from "./tuning";
import type { Emotion } from "./types";

export type TouchZone = "head" | "leftCheek" | "rightCheek" | "shoulder";
export const FACE_WIDTH = 140 / 768;

export function clamp(value: number, min = -1, max = 1) {
  return Math.max(min, Math.min(max, value));
}

class Spring {
  value = 0;
  private velocity = 0;

  constructor(private frequency: number, private damping: number) {}

  step(target: number, dt: number) {
    // Short substeps keep the stiffer cheek springs stable even at 20 fps.
    const steps = Math.ceil(dt * 120);
    for (let i = 0; i < steps; i++) {
      const acceleration = (target - this.value) * this.frequency ** 2
        - 2 * this.damping * this.frequency * this.velocity;
      this.velocity += acceleration * (dt / steps);
      this.value += this.velocity * (dt / steps);
    }
    return this.value;
  }
}

export class ClaudePose {
  private contact: TouchZone | null = null;
  private held = false;
  private contactTime = 0;
  private dx = 0;
  private dy = 0;
  private readonly gazeX = new Spring(22, 0.92);
  private readonly gazeY = new Spring(22, 0.92);
  private readonly yaw = new Spring(7, 0.88);
  private readonly pitch = new Spring(7, 0.88);
  private readonly roll = new Spring(8, 0.82);
  private readonly nod = new Spring(10, 0.78);
  private readonly hair = new Spring(5, 0.6);
  private readonly dragX = new Spring(21, 0.73);
  private readonly dragY = new Spring(21, 0.73);
  private readonly left = new Spring(25, 0.52);
  private readonly right = new Spring(25, 0.52);
  private readonly pat = new Spring(19, 0.56);
  private readonly shrug = new Spring(21, 0.55);

  touch(zone: TouchZone | null, dx: number, dy: number) {
    if (!zone) {
      // Keep a tap visible even when down and up both precede the next frame.
      this.held = false;
      return;
    }
    if (!this.held || zone !== this.contact) this.contactTime = 0;
    this.held = true;
    this.contact = zone;
    this.dx = clamp(dx);
    this.dy = clamp(dy);
  }

  update(dt: number, t: number, pointer: { x: number; y: number }, tuning: Tuning, emotion: Emotion, reduced: boolean) {
    this.contactTime += dt;
    if (!this.held && this.contactTime >= 0.16) this.contact = null;
    const zone = this.contact;
    const pat = this.pat.step(zone === "head" ? 1 : 0, dt);
    const shrug = this.shrug.step(zone === "shoulder" ? 1 : 0, dt);
    const left = this.left.step(zone === "leftCheek" ? 1 : 0, dt);
    const right = this.right.step(zone === "rightCheek" ? 1 : 0, dt);
    const dragX = this.dragX.step(zone ? this.dx : 0, dt);
    const dragY = this.dragY.step(zone ? this.dy : 0, dt);

    const motion = reduced ? 0.32 : 1;
    const idle = reduced ? 0 : tuning.breath;
    const breath = Math.sin(t * 1.62) * idle;
    const sway = (Math.sin(t * 0.82) + 0.34 * Math.sin(t * 1.35)) * idle;
    const x = pointer.x * tuning.gaze + (emotion === "pout" ? 0.42 : 0);
    const y = pointer.y * tuning.gaze + (emotion === "thinking" ? -0.32 : emotion === "shy" ? 0.25 : 0);
    // Eyes arrive first, followed by the head and the loose ends of the hair.
    const eyeX = this.gazeX.step(clamp(x), dt);
    const eyeY = this.gazeY.step(clamp(y), dt);
    const yaw = this.yaw.step(clamp(x * tuning.head, -1.5, 1.5), dt) * motion;
    const pitch = this.pitch.step(clamp(y * tuning.head, -1.5, 1.5), dt) * motion;
    const lean = emotion === "thinking" ? -0.073 : emotion === "pout" ? 0.048 : emotion === "happy" ? 0.028 : 0;
    const roll = motion * this.roll.step(
      lean + yaw * 0.03 + sway * 0.008 + pat * 0.04 + (right - left) * 0.049 + dragX * 0.075 - shrug * 0.052, dt,
    );
    const nod = this.nod.step(emotion === "shy" ? 0.008 : emotion === "happy" ? -0.004 : 0, dt);
    const hair = this.hair.step(yaw * 0.6 + sway * 0.48 + roll * 6 + dragX * 0.5, dt);
    return {
      eyeX, eyeY, yaw, roll, left, right, pat,
      breath, sway, hair, dragX, dragY, shrug: shrug * motion,
      offsetX: motion * (dragX * 0.012 + (right - left) * 0.005),
      offsetY: pitch * 0.008 + motion * (nod + pat * 0.018 - shrug * 0.011 + dragY * 0.008),
    };
  }
}

function falloff(x: number, y: number) {
  return Math.max(0, 1 - x * x - y * y) ** 2;
}

// Concentrate triangles on the face while leaving relatively rigid clothing coarse.
function axis(start: number, end: number, before: number, inside: number, after: number) {
  const values = [0];
  for (const [from, to, count] of [[0, start, before], [start, end, inside], [end, 1, after]]) {
    for (let i = 1; i <= count; i++) values.push(from + (to - from) * i / count);
  }
  return values;
}

export class PoseMesh {
  readonly vertices: Float32Array;
  readonly indices: Uint16Array;
  private readonly weights: ReturnType<PoseMesh["weightsAt"]>[] = [];
  private readonly anchorIndex: number;

  constructor(private readonly rig: RigMetadata) {
    const { x, y } = rig.faceCenter;
    const cols = axis(x - 0.17, x + 0.17, 8, 24, 8);
    const rows = axis(y - 0.07, y + 0.07, 6, 18, 18);
    const stride = cols.length;
    const centerCol = cols.findIndex(u => Math.abs(u - x) < 1e-6);
    const centerRow = rows.findIndex(v => Math.abs(v - y) < 1e-6);
    this.anchorIndex = 4 * (centerRow * stride + centerCol);
    this.vertices = new Float32Array(stride * rows.length * 4);
    const indices: number[] = [];
    for (const v of rows) {
      for (const u of cols) {
        const i = this.weights.length;
        this.vertices.set([u, v, u, v], i * 4);
        this.weights.push(this.weightsAt(u, v));
        if (i >= stride && i % stride !== 0) {
          const a = i - stride - 1;
          indices.push(a, a + 1, i - 1, i - 1, a + 1, i);
        }
      }
    }
    this.indices = new Uint16Array(indices);
  }

  private weightsAt(u: number, v: number) {
    const face = this.rig.faceCenter;
    const dx = u - face.x;
    const dy = v - face.y;
    const head = clamp((0.39 - v) / 0.14, 0, 1);
    return {
      head: head * head * (3 - 2 * head),
      // Stop extending the neck's lever arm beyond the hair silhouette.
      lever: clamp(u - this.rig.neckPivot.x, -0.205, 0.205),
      face: falloff(dx / 0.16, dy / 0.13),
      crown: falloff(dx / 0.14, (dy + 0.17) / 0.11),
      left: falloff((dx + 0.062) / 0.083, (dy - 0.007) / 0.041),
      right: falloff((dx - 0.062) / 0.083, (dy - 0.007) / 0.041),
      shoulder: falloff(dx / 0.33, (v - 0.37) / 0.2),
      hair: clamp((Math.abs(dx) - 0.12) / 0.17, 0, 1) * falloff(0, (v - 0.48) / 0.44),
    };
  }

  update(p: ReturnType<ClaudePose["update"]>, anchor: { x: number; y: number }) {
    const { neckPivot: neck, width, height } = this.rig;
    const vertices = this.vertices;
    const cos = Math.cos(p.roll) - 1;
    const sin = Math.sin(p.roll);
    const aspect = width / height;
    const pullLeft = p.left * (-0.009 + p.dragX * 0.012);
    const pullRight = p.right * (0.009 + p.dragX * 0.012);
    const lift = -0.002 + p.dragY * 0.008;
    for (let i = 0; i < vertices.length; i += 4) {
      const w = this.weights[i / 4];
      const u = vertices[i + 2], v = vertices[i + 3];
      const dx = u - neck.x, dy = v - neck.y;
      const rx = dx * cos - dy * sin / aspect;
      const ry = w.lever * sin * aspect + dy * cos;
      vertices[i] = u + w.head * (rx + p.offsetX + p.yaw * 0.012)
        + w.face * (p.yaw * 0.008 - dx * Math.abs(p.yaw) * 0.035)
        + w.left * pullLeft + w.right * pullRight
        + 0.006 * p.sway * (1 - v) + w.hair * p.hair * 0.016;
      vertices[i + 1] = v + w.head * (ry + p.offsetY) + w.crown * p.pat * 0.009
        + (w.left * p.left + w.right * p.right) * lift
        - 0.003 * p.breath * (1 - v) - w.shoulder * (0.003 * p.breath + p.shrug * 0.016);
    }
    anchor.x = vertices[this.anchorIndex];
    anchor.y = vertices[this.anchorIndex + 1];
  }

  // Invert the drawn triangle to source UV. This tracks the actual cheeks during
  // a tilt or a drag, including non-uniform motion and tuning changes.
  hitTest(x: number, y: number): TouchZone | null {
    const v = this.vertices;
    for (let i = 0; i < this.indices.length; i += 3) {
      const a = this.indices[i] * 4, b = this.indices[i + 1] * 4, c = this.indices[i + 2] * 4;
      if (y < Math.min(v[a + 1], v[b + 1], v[c + 1]) || y > Math.max(v[a + 1], v[b + 1], v[c + 1])) continue;
      const bx = v[b] - v[a], by = v[b + 1] - v[a + 1];
      const cx = v[c] - v[a], cy = v[c + 1] - v[a + 1];
      const det = bx * cy - by * cx;
      const s = ((x - v[a]) * cy - (y - v[a + 1]) * cx) / det;
      const t = (bx * (y - v[a + 1]) - by * (x - v[a])) / det;
      if (!(s >= 0 && t >= 0 && s + t <= 1)) continue;
      const dx = (1 - s - t) * v[a + 2] + s * v[b + 2] + t * v[c + 2] - this.rig.faceCenter.x;
      const dy = (1 - s - t) * v[a + 3] + s * v[b + 3] + t * v[c + 3] - this.rig.faceCenter.y;
      if (dy < -0.041 && falloff(dx / 0.16, (dy + 0.089) / 0.108)) return "head";
      if (falloff(dx / 0.115, dy / 0.058)) return dx < 0 ? "leftCheek" : "rightCheek";
      if (falloff((Math.abs(dx) - 0.126) / 0.089, (dy - 0.151) / 0.054)) return "shoulder";
      return null;
    }
    return null;
  }
}
