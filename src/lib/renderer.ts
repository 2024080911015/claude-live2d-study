import { BACKGROUND_FILES, EXPRESSION_FILES, FALLBACK_RIG, type RigMetadata, type TimeOfDay } from "./rigMeta";
import type { Tuning } from "./tuning";
import type { Emotion } from "./types";

type TexMap = Record<string, WebGLTexture>;

const VERT = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uPrev;
uniform sampler2D uBlink;
uniform sampler2D uTalk;
uniform float uFade;
uniform float uBlinkAmt;
uniform float uMouth;
uniform vec2 uLeftEye;
uniform vec2 uRightEye;
uniform vec2 uMouthPos;
uniform float uIsChar;

float ellipse(vec2 uv, vec2 c, vec2 r) {
  vec2 d = (uv - c) / r;
  return 1.0 - smoothstep(0.72, 1.05, dot(d, d));
}

void main() {
  vec4 prev = texture2D(uPrev, vUv);
  vec4 base = texture2D(uBase, vUv);
  vec4 color = mix(prev, base, uFade);
  if (uIsChar > 0.5) {
    float eyes = max(
      ellipse(vUv, uLeftEye, vec2(0.055, 0.032)),
      ellipse(vUv, uRightEye, vec2(0.055, 0.032))
    );
    vec4 blink = texture2D(uBlink, vUv);
    color = mix(color, blink, eyes * uBlinkAmt * blink.a);
    float mouth = ellipse(vUv, uMouthPos, vec2(0.048, 0.034));
    vec4 talk = texture2D(uTalk, vUv);
    color = mix(color, talk, mouth * uMouth * talk.a);
  }
  if (color.a < 0.01) discard;
  gl_FragColor = color;
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "compile");
  }
  return shader;
}

type DecodedImage = ImageBitmap | HTMLImageElement;

function loadHtmlImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`无法加载 ${src}`));
    image.src = src;
  });
}

/** Decode off the main thread with createImageBitmap; fall back to <img> when unavailable. */
async function loadImage(src: string): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function" && typeof fetch === "function") {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`无法加载 ${src}`);
      const blob = await response.blob();
      // Keep straight (non-premultiplied) alpha and original colours so blending matches <img> uploads.
      return await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    } catch {
      // fall through to HTMLImageElement
    }
  }
  const image = await loadHtmlImage(src);
  if (typeof image.decode === "function") {
    try {
      await image.decode();
    } catch {
      // decode() can reject for already-loaded images in some browsers; onload already fired.
    }
  }
  return image;
}

/** Cap backing-store resolution: 150%/200% Windows scaling would otherwise shade 2.25x-4x pixels. */
export function renderPixelRatio() {
  return Math.min(window.devicePixelRatio || 1, 1.5);
}

function makeTexture(gl: WebGLRenderingContext, image: DecodedImage) {
  const texture = gl.createTexture();
  if (!texture) throw new Error("texture");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  return texture;
}

function spring(current: number, target: number, velocity: number, dt: number, stiffness: number, damping: number) {
  const nextVel = velocity + (target - current) * stiffness * dt - velocity * damping * dt;
  return { value: current + nextVel * dt, velocity: nextVel };
}

export class ClaudeStage {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private textures: TexMap = {};
  private rig: RigMetadata = FALLBACK_RIG;
  private tuning: Tuning;
  private emotion: Emotion = "neutral";
  private prevEmotion: Emotion = "neutral";
  private emotionFade = 1;
  private timeOfDay: TimeOfDay = "day";
  private prevTime: TimeOfDay = "day";
  private bgFade = 1;
  private pointer = { x: 0, y: 0 };
  private yaw = { value: 0, velocity: 0 };
  private pitch = { value: 0, velocity: 0 };
  private blinkAmt = 0;
  private blinkPhase: "idle" | "closing" | "closed" | "opening" = "idle";
  private blinkTimer = 2.8;
  private blinkHold = 0;
  private doubleBlink = false;
  private mouth = 0;
  private mouthTarget = 0;
  private raf = 0;
  private last = 0;
  private running = false;
  private hair = 0;
  private paused = false;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private attribs = { pos: -1, uv: -1 };
  private readonly cols = 18;
  private readonly rows = 26;
  private mesh = new Float32Array(18 * 26 * 6 * 4);
  private packedMesh = new Float32Array(18 * 26 * 6 * 4);
  private packedQuad = new Float32Array(24);
  private readonly quad = new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 1]);
  private onVisibility = () => {
    if (document.hidden) {
      this.paused = true;
      cancelAnimationFrame(this.raf);
    } else if (this.paused) {
      this.paused = false;
      this.last = performance.now();
      if (this.running) this.raf = requestAnimationFrame(this.loop);
    }
  };
  private loop = (now: number) => {
    if (!this.running || this.paused) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.frame(dt, now / 1000);
    this.raf = requestAnimationFrame(this.loop);
  };
  headAnchor = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, tuning: Tuning) {
    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("当前浏览器无法启用 WebGL");
    this.canvas = canvas;
    this.gl = gl;
    this.tuning = tuning;
    const program = gl.createProgram();
    if (!program) throw new Error("program");
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "link");
    }
    this.program = program;
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error("buffer");
    this.buffer = buffer;
    for (const name of [
      "uBase",
      "uPrev",
      "uBlink",
      "uTalk",
      "uFade",
      "uBlinkAmt",
      "uMouth",
      "uLeftEye",
      "uRightEye",
      "uMouthPos",
      "uIsChar",
    ]) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.attribs = { pos: gl.getAttribLocation(program, "aPos"), uv: gl.getAttribLocation(program, "aUv") };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  async load() {
    const entries = await Promise.all([
      ...Object.entries(EXPRESSION_FILES).map(async ([key, src]) => [key, await loadImage(src)] as const),
      ...Object.entries(BACKGROUND_FILES).map(async ([key, src]) => [key, await loadImage(src)] as const),
    ]);
    for (const [key, image] of entries) this.textures[key] = makeTexture(this.gl, image);
    try {
      const response = await fetch("/assets/rig_metadata.json");
      if (response.ok) this.rig = { ...FALLBACK_RIG, ...(await response.json()) };
    } catch {
      this.rig = FALLBACK_RIG;
    }
  }

  setTuning(tuning: Tuning) {
    this.tuning = tuning;
  }

  setPointer(x: number, y: number) {
    this.pointer.x = Math.max(-1, Math.min(1, x));
    this.pointer.y = Math.max(-1, Math.min(1, y));
  }

  setMouth(value: number) {
    this.mouthTarget = Math.max(0, Math.min(1, value));
  }

  setEmotion(emotion: Emotion) {
    if (emotion === this.emotion) return;
    this.prevEmotion = this.emotion;
    this.emotion = emotion;
    this.emotionFade = 0;
  }

  setTimeOfDay(time: TimeOfDay) {
    if (time === this.timeOfDay) return;
    this.prevTime = this.timeOfDay;
    this.timeOfDay = time;
    this.bgFade = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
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

  private baseKey(emotion: Emotion) {
    if (emotion === "happy" || emotion === "shy" || emotion === "pout") return emotion;
    return "neutral";
  }

  private frame(dt: number, time: number) {
    const canvas = this.canvas;
    const dpr = renderPixelRatio();
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.08, 0.05, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.emotionFade = Math.min(1, this.emotionFade + dt * 3.2);
    this.bgFade = Math.min(1, this.bgFade + dt * 1.4);
    this.mouth += (this.mouthTarget * this.tuning.mouth - this.mouth) * Math.min(1, dt * 14);

    const gaze = this.tuning.gaze;
    const yawTarget = this.pointer.x * 0.9 * gaze + (this.emotion === "pout" ? 0.55 : 0);
    const pitchTarget = this.pointer.y * 0.7 * gaze + (this.emotion === "thinking" ? -0.15 : 0);
    this.yaw = spring(this.yaw.value, yawTarget, this.yaw.velocity, dt, 18, 8);
    this.pitch = spring(this.pitch.value, pitchTarget, this.pitch.velocity, dt, 18, 8);
    this.hair += ((Math.sin(time * 1.3) * 0.5 + this.yaw.value * 0.35) - this.hair) * Math.min(1, dt * 3);

    this.updateBlink(dt);

    this.drawBackground(width, height);
    this.drawCharacter(width, height, time);
  }

  private updateBlink(dt: number) {
    const speed = Math.max(0.35, this.tuning.blink);
    if (this.blinkPhase === "idle") {
      this.blinkTimer -= dt * speed;
      this.blinkAmt = Math.max(0, this.blinkAmt - dt * 8);
      if (this.blinkTimer <= 0) {
        this.blinkPhase = "closing";
        this.doubleBlink = Math.random() < 0.18;
      }
      return;
    }
    if (this.blinkPhase === "closing") {
      this.blinkAmt = Math.min(1, this.blinkAmt + dt * 14 * speed);
      if (this.blinkAmt >= 1) {
        this.blinkPhase = "closed";
        this.blinkHold = 0.05 + Math.random() * 0.05;
      }
      return;
    }
    if (this.blinkPhase === "closed") {
      this.blinkHold -= dt;
      if (this.blinkHold <= 0) this.blinkPhase = "opening";
      return;
    }
    this.blinkAmt = Math.max(0, this.blinkAmt - dt * 10 * speed);
    if (this.blinkAmt <= 0) {
      if (this.doubleBlink) {
        this.doubleBlink = false;
        this.blinkPhase = "closing";
      } else {
        this.blinkPhase = "idle";
        this.blinkTimer = 2.5 + Math.random() * 3;
      }
    }
  }

  private drawBackground(width: number, height: number) {
    const parallaxX = -this.pointer.x * 18;
    const parallaxY = -this.pointer.y * 10;
    this.drawQuad({
      width,
      height,
      x: parallaxX - 24,
      y: parallaxY - 16,
      w: width + 48,
      h: height + 32,
      base: this.textures[this.timeOfDay],
      prev: this.textures[this.prevTime],
      fade: this.bgFade,
      isChar: false,
      mesh: null,
    });
  }

  private drawCharacter(width: number, height: number, time: number) {
    const breathAmp = this.tuning.breath;
    const breath = Math.sin(time * 1.7) * 0.5 + 0.5;
    const sway = Math.sin(time * 0.7) * breathAmp;
    const mobile = this.canvas.clientWidth < 760 && this.canvas.clientHeight > this.canvas.clientWidth;
    const topSafe = height * (mobile ? 0.2 : 0.14);
    let charH = Math.min(height - topSafe - height * 0.02, height * (mobile ? 0.78 : 0.92) * this.tuning.scale);
    if (mobile) {
      // Portrait phones: size the character so head + upper torso fit in the visible band
      // between the slim top bar (~64px) and the compact bottom chat dock (~35% of height).
      charH = height * 0.7 * this.tuning.scale;
    }
    const charW = charH * (this.rig.width / this.rig.height);
    const x = width * 0.5 - charW * 0.5 + this.tuning.offsetX * width * 0.25 + sway * width * 0.012;
    let y = Math.max(
      topSafe,
      height - charH * 0.98 + this.tuning.offsetY * height * 0.2 - breath * breathAmp * height * 0.008,
    );
    if (mobile) {
      const dpr = height / Math.max(1, this.canvas.clientHeight);
      const topBarBottom = 66 * dpr;
      // Put the face centre around 27% of the viewport height.
      y = height * 0.27 - this.rig.faceCenter.y * charH + this.tuning.offsetY * height * 0.1;
      y = Math.max(y, topBarBottom - 0.02 * charH);
      y -= breath * breathAmp * height * 0.004;
    }

    const cols = this.cols;
    const rows = this.rows;
    const verts = this.mesh;
    let vi = 0;
    const head = this.tuning.head;
    const yaw = this.yaw.value * head;
    const pitch = this.pitch.value * head;
    const tilt = (this.emotion === "thinking" ? -0.08 : this.emotion === "pout" ? 0.05 : 0) + this.pointer.x * 0.03 * head;
    const neck = this.rig.neckPivot;

    const deform = (u: number, v: number) => {
      let px = u;
      let py = v;
      const headW = Math.max(0, Math.min(1, (neck.y + 0.02 - v) / 0.22));
      const bodyW = Math.max(0, Math.min(1, (v - 0.28) / 0.5));
      py -= breath * breathAmp * 0.012 * Math.max(0, 1 - Math.abs(v - 0.42) / 0.16);
      px += sway * 0.012 * (1 - v);
      const dx = px - neck.x;
      const dy = py - neck.y;
      const roll = tilt * headW;
      const rx = neck.x + dx * Math.cos(roll) - dy * Math.sin(roll);
      const ry = neck.y + dx * Math.sin(roll) + dy * Math.cos(roll);
      px = rx + yaw * 0.038 * headW;
      py = ry + pitch * 0.028 * headW;
      px = neck.x + (px - neck.x) * (1 - Math.abs(yaw) * 0.06 * headW);
      const hairW = Math.max(0, Math.abs(u - 0.5) - 0.16) * Math.max(0, 0.78 - v);
      px += this.hair * 0.02 * hairW * 4;
      py += bodyW * 0;
      deformOut[0] = px;
      deformOut[1] = py;
    };
    const deformOut = new Float64Array(2);

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const u0 = col / cols;
        const v0 = row / rows;
        const u1 = (col + 1) / cols;
        const v1 = (row + 1) / rows;
        deform(u0, v0);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u0;
        verts[vi++] = v0;
        deform(u1, v0);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u1;
        verts[vi++] = v0;
        deform(u0, v1);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u0;
        verts[vi++] = v1;
        deform(u1, v0);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u1;
        verts[vi++] = v0;
        deform(u1, v1);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u1;
        verts[vi++] = v1;
        deform(u0, v1);
        verts[vi++] = deformOut[0];
        verts[vi++] = deformOut[1];
        verts[vi++] = u0;
        verts[vi++] = v1;
      }
    }

    deform(this.rig.faceCenter.x, this.rig.faceCenter.y);
    this.headAnchor.x = ((x + deformOut[0] * charW) / width) * this.canvas.clientWidth;
    this.headAnchor.y = ((y + deformOut[1] * charH) / height) * this.canvas.clientHeight;

    this.drawQuad({
      width,
      height,
      x,
      y,
      w: charW,
      h: charH,
      base: this.textures[this.baseKey(this.emotion)],
      prev: this.textures[this.baseKey(this.prevEmotion)],
      fade: this.emotionFade,
      isChar: true,
      mesh: verts,
    });
  }

  private drawQuad(opts: {
    width: number;
    height: number;
    x: number;
    y: number;
    w: number;
    h: number;
    base: WebGLTexture;
    prev: WebGLTexture;
    fade: number;
    isChar: boolean;
    mesh: Float32Array | null;
  }) {
    const gl = this.gl;
    const u = this.uniforms;
    gl.useProgram(this.program);
    const source = opts.mesh ?? this.quad;
    const out = opts.mesh ? this.packedMesh : this.packedQuad;
    for (let i = 0; i < source.length; i += 4) {
      const px = opts.x + source[i] * opts.w;
      const py = opts.y + source[i + 1] * opts.h;
      out[i] = (px / opts.width) * 2 - 1;
      out[i + 1] = 1 - (py / opts.height) * 2;
      out[i + 2] = source[i + 2];
      out[i + 3] = source[i + 3];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW);
    const stride = 16;
    const aPos = this.attribs.pos;
    const aUv = this.attribs.uv;
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, stride, 0);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, stride, 8);

    const bind = (name: string, texture: WebGLTexture, unit: number) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(u[name], unit);
    };
    bind("uBase", opts.base, 0);
    bind("uPrev", opts.prev, 1);
    bind("uBlink", this.textures.blink, 2);
    bind("uTalk", this.textures.talk, 3);
    gl.uniform1f(u.uFade, opts.fade);
    gl.uniform1f(u.uBlinkAmt, opts.isChar ? this.blinkAmt : 0);
    gl.uniform1f(u.uMouth, opts.isChar ? this.mouth : 0);
    gl.uniform2f(u.uLeftEye, this.rig.leftEye.x, this.rig.leftEye.y);
    gl.uniform2f(u.uRightEye, this.rig.rightEye.x, this.rig.rightEye.y);
    gl.uniform2f(u.uMouthPos, this.rig.mouth.x, this.rig.mouth.y);
    gl.uniform1f(u.uIsChar, opts.isChar ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, source.length / 4);
  }
}
