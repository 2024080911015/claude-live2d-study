import { clamp, ClaudePose, FACE_WIDTH, PoseMesh, type TouchZone } from "./pose";
import { BACKGROUND_FILES, EXPRESSION_FILES, FALLBACK_RIG, type RigMetadata, type TimeOfDay } from "./rigMeta";
import type { Tuning } from "./tuning";
import type { Emotion } from "./types";

type TexMap = Record<string, WebGLTexture>;

const VERT = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
uniform vec4 uTransform;
void main() {
  vUv = aUv;
  gl_Position = vec4(uTransform.xy + aPos * uTransform.zw, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uPrev;
uniform sampler2D uNeutral;
uniform sampler2D uBlink;
uniform sampler2D uTalk;
uniform float uFade;
uniform vec2 uShift;
uniform vec2 uBlinkAmt;
uniform vec2 uGaze;
uniform float uMouth;
uniform vec2 uLeftEye;
uniform vec2 uRightEye;
uniform vec2 uMouthPos;
uniform float uIsChar;

float ellipse(vec2 diff, vec2 r) {
  vec2 d = diff / r;
  return 1.0 - smoothstep(0.53, 1.0, dot(d, d));
}

void main() {
  if (uIsChar < 0.5) {
    vec4 bg = texture2D(uBase, vUv);
    if (uFade < 1.0) bg = mix(texture2D(uPrev, vUv), bg, uFade);
    gl_FragColor = bg;
    return;
  }
  // Keep the original hair, ribbon and dress fixed between expressions.
  vec4 color = texture2D(uNeutral, vUv);
  vec2 midEyes = (uLeftEye + uRightEye) * 0.5;
  float face = ellipse(vUv - mix(midEyes, uMouthPos, 0.4), vec2(0.119, 0.077));
  if (face > 0.0) {
    bool left = vUv.x < midEyes.x;
    vec2 eye = left ? uLeftEye : uRightEye;
    vec2 d = vUv - eye;
    float lid = left ? uBlinkAmt.x : uBlinkAmt.y;
    float eyes = ellipse(d, vec2(0.055, 0.024));
    // Track the iris inside the eyelid. Compress the opening before switching to the closed lash.
    vec2 uv = vUv - uGaze * ellipse(d, vec2(0.022, 0.011)) * (1.0 - lid);
    uv.y += (d.y - 0.004) * eyes * lid * 0.65;
    vec4 expression = texture2D(uBase, uv + vec2(0.0, uShift.x));
    if (uFade < 1.0) {
      expression = mix(texture2D(uPrev, uv + vec2(0.0, uShift.y)), expression, uFade);
    }
    color = mix(color, expression, face);
    if (eyes > 0.0 && lid > 0.0) {
      vec4 blink = texture2D(uBlink, vUv - vec2(0.0, 0.0024));
      color = mix(color, blink, eyes * smoothstep(0.25, 0.8, lid));
    }
    if (uMouth > 0.01) {
      vec2 offset = vUv - uMouthPos;
      float mouth = ellipse(offset, vec2(0.037, 0.019));
      // Vary the actual aperture with speech amplitude instead of fading an open mouth.
      vec2 talkUv = vUv;
      talkUv.y += offset.y * (1.0 / (0.24 + 0.76 * uMouth) - 1.0)
        * ellipse(offset, vec2(0.032, 0.015));
      vec4 talk = texture2D(uTalk, talkUv);
      color = mix(color, talk, mouth * smoothstep(0.01, 0.18, uMouth));
    }
  }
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

// Measured alignment of the facial details relative to the neutral drawing.
const EXPRESSION_SHIFT = { neutral: 0, happy: -2 / 1024, pout: -1 / 1024, shy: -2 / 1024 };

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
  private readonly pose = new ClaudePose();
  private readonly reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  private readonly indexBuffer: WebGLBuffer;
  private readonly quadBuffer: WebGLBuffer;
  private mesh!: PoseMesh;
  private bounds = { x: 0, y: 0, w: 0, h: 0 };
  private bgAspect = 16 / 9;
  private parallax = { x: 0, y: 0 };
  private elapsed = 0;
  private disposed = false;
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
  private paused = false;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private attribs = { pos: -1, uv: -1 };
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
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    this.elapsed += dt;
    this.frame(dt, this.elapsed);
    this.raf = requestAnimationFrame(this.loop);
  };
  headSize = 0;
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
    for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const shader = compile(gl, type, source);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "link");
    }
    this.program = program;
    const buffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();
    const quadBuffer = gl.createBuffer();
    if (!buffer || !indexBuffer || !quadBuffer) throw new Error("buffer");
    this.buffer = buffer;
    this.indexBuffer = indexBuffer;
    this.quadBuffer = quadBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      0, 0, 0, 0,  1, 0, 1, 0,  0, 1, 0, 1,  1, 1, 1, 1,
    ]), gl.STATIC_DRAW);
    for (const name of [
      "uTransform",
      "uNeutral",
      "uShift",
      "uGaze",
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
    const assets = { ...EXPRESSION_FILES, ...BACKGROUND_FILES };
    await Promise.all(Object.entries(assets).map(async ([key, src]) => {
      const image = await loadImage(src);
      try {
        if (this.disposed) return;
        if (key === "day") this.bgAspect = image.width / image.height;
        this.textures[key] = makeTexture(this.gl, image);
      } finally {
        if ("close" in image) image.close();
      }
    }));
    if (this.disposed) return;
    try {
      const response = await fetch("./assets/rig_metadata.json", { cache: "no-cache" });
      if (response.ok) this.rig = { ...FALLBACK_RIG, ...(await response.json()) };
    } catch {
      this.rig = FALLBACK_RIG;
    }
    if (this.disposed) return;
    this.mesh = new PoseMesh(this.rig);
    const gl = this.gl;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.mesh.indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.mesh.vertices.byteLength, gl.DYNAMIC_DRAW);
  }

  hitTest(x: number, y: number): TouchZone | null {
    const box = this.bounds;
    if (!this.running || !box.w || !box.h) return null;
    const u = (x - box.x) / box.w, v = (y - box.y) / box.h;
    if (u < 0.2 || u > 0.8 || v < 0 || v > 0.5) return null;
    return this.mesh.hitTest(u, v);
  }

  setTouch(zone: TouchZone | null, dx = 0, dy = 0) {
    const distance = Math.max(24, this.headSize * 0.42);
    this.pose.touch(zone, dx / distance, dy / distance);
  }

  setTuning(tuning: Tuning) {
    this.tuning = tuning;
  }

  setPointer(x: number, y: number) {
    this.pointer.x = clamp(x);
    this.pointer.y = clamp(y);
  }

  setMouth(value: number) {
    this.mouthTarget = clamp(value, 0, 1);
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
    if (this.running || this.disposed) return;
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

  dispose() {
    this.stop();
    this.disposed = true;
    const gl = this.gl;
    for (const texture of Object.values(this.textures)) gl.deleteTexture(texture);
    gl.deleteBuffer(this.buffer);
    gl.deleteBuffer(this.indexBuffer);
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteProgram(this.program);
  }

  private baseKey(emotion: Emotion) {
    if (emotion === "happy" || emotion === "shy" || emotion === "pout") return emotion;
    return "neutral";
  }

  private frame(dt: number, time: number) {
    // Work in CSS pixels all the way through layout and hit testing.
    const canvas = this.canvas;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const dpr = renderPixelRatio();
    if (canvas.width !== Math.floor(width * dpr)) canvas.width = Math.floor(width * dpr);
    if (canvas.height !== Math.floor(height * dpr)) canvas.height = Math.floor(height * dpr);
    const gl = this.gl;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.program);
    this.emotionFade = Math.min(1, this.emotionFade + dt * 4.5);
    this.bgFade = Math.min(1, this.bgFade + dt * 1.4);
    const target = clamp(this.mouthTarget * this.tuning.mouth, 0, 1);
    this.mouth += (target - this.mouth) * (1 - Math.exp(-dt * (target > this.mouth ? 32 : 19)));
    this.updateBlink(dt);

    const pose = this.pose.update(dt, time, this.pointer, this.tuning, this.emotion, this.reduced.matches);
    const u = this.uniforms;
    this.bind("uNeutral", this.textures.neutral, 2);
    this.bind("uBlink", this.textures.blink, 3);
    this.bind("uTalk", this.textures.talk, 4);
    gl.uniform2f(u.uGaze, pose.eyeX * 0.0032, pose.eyeY * 0.0014);
    gl.uniform2f(u.uLeftEye, this.rig.leftEye.x, this.rig.leftEye.y);
    gl.uniform2f(u.uRightEye, this.rig.rightEye.x, this.rig.rightEye.y);
    gl.uniform2f(u.uMouthPos, this.rig.mouth.x, this.rig.mouth.y);
    gl.uniform1f(u.uMouth, this.mouth);
    const both = Math.max(this.blinkAmt, pose.pat);
    gl.uniform2f(u.uBlinkAmt, Math.min(1, Math.max(both, pose.left)), Math.min(1, Math.max(both, pose.right)));

    const follow = this.reduced.matches ? 0 : 1;
    const response = 1 - Math.exp(-dt * 5);
    this.parallax.x += (this.pointer.x * follow - this.parallax.x) * response;
    this.parallax.y += (this.pointer.y * follow - this.parallax.y) * response;
    // Cover the screen without squeezing the study on portrait phones.
    const bgW = Math.max(width + 32, (height + 24) * this.bgAspect);
    const bgH = bgW / this.bgAspect;
    const bgX = (width - bgW) * 0.46 - this.parallax.x * 12;
    const bgY = (height - bgH) * 0.5 - this.parallax.y * 8;
    this.transform(width, height, bgX, bgY, bgW, bgH);
    this.bind("uBase", this.textures[this.timeOfDay], 0);
    this.bind("uPrev", this.textures[this.prevTime], 1);
    gl.uniform1f(u.uFade, this.bgFade);
    gl.uniform1f(u.uIsChar, 0);
    this.bindBuffer(this.quadBuffer);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const portrait = width < 760 && height > width;
    const charH = height * (portrait ? 0.94 : 1.1) * this.tuning.scale;
    const charW = charH * this.rig.width / this.rig.height;
    const x = (width - charW) * 0.5 + this.tuning.offsetX * width * 0.25;
    const top = Math.max(portrait ? 60 : 84, height * (portrait ? 0.08 : 0.1));
    const y = Math.max(top - charH * 0.02, Math.max(height - charH, top) + this.tuning.offsetY * height * 0.12);
    this.bounds = { x, y, w: charW, h: charH };
    this.mesh.update(pose, this.headAnchor);
    this.headAnchor.x = x + charW * this.headAnchor.x;
    this.headAnchor.y = y + charH * this.headAnchor.y;
    this.headSize = FACE_WIDTH * charW;

    const base = this.baseKey(this.emotion);
    const prev = this.baseKey(this.prevEmotion);
    this.transform(width, height, x, y, charW, charH);
    this.bind("uBase", this.textures[base], 0);
    this.bind("uPrev", this.textures[prev], 1);
    gl.uniform2f(u.uShift, EXPRESSION_SHIFT[base], EXPRESSION_SHIFT[prev]);
    gl.uniform1f(u.uFade, this.emotionFade);
    gl.uniform1f(u.uIsChar, 1);
    this.bindBuffer(this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.mesh.vertices);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.drawElements(gl.TRIANGLES, this.mesh.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  private transform(width: number, height: number, x: number, y: number, w: number, h: number) {
    this.gl.uniform4f(this.uniforms.uTransform, x * 2 / width - 1, 1 - y * 2 / height, w * 2 / width, -h * 2 / height);
  }

  private bindBuffer(buffer: WebGLBuffer) {
    const gl = this.gl;
    const { pos, uv } = this.attribs;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(pos);
    gl.enableVertexAttribArray(uv);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
  }

  private bind(name: string, texture: WebGLTexture, unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.uniforms[name], unit);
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
        this.blinkPhase = "idle";
        this.blinkTimer = 0.09 * speed;
      } else {
        this.blinkPhase = "idle";
        this.blinkTimer = 2.5 + Math.random() * 3;
      }
    }
  }
}
