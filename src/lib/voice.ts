import { deliveryFor, syllables, type Delivery } from "./prosody";
import { tightenPauses } from "./speechTiming";
import type { Emotion, JaVoiceId } from "./types";

export type VoiceSettings = {
  muted: boolean;
  delivery: Delivery;
  rate: number;
  pitch: number;
  neuralVoice: JaVoiceId;
  showJapanese: boolean;
  useCustomTts: boolean;
  ttsEndpoint: string;
  ttsKey: string;
  ttsVoice: string;
  ttsModel: string;
};

export const VOICE_KEY = "claude-companion-voice";

export const DEFAULT_VOICE: VoiceSettings = {
  muted: false,
  delivery: "natural",
  rate: 1,
  pitch: 1.05,
  neuralVoice: "ja-JP-NanamiNeural",
  showJapanese: true,
  useCustomTts: false,
  ttsEndpoint: "",
  ttsKey: "",
  ttsVoice: "alloy",
  ttsModel: "tts-1",
};

export function loadVoice(): VoiceSettings {
  try {
    const raw = localStorage.getItem(VOICE_KEY);
    if (!raw) return { ...DEFAULT_VOICE };
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    const neuralVoice =
      parsed.neuralVoice === "ja-JP-MayuNeural" || parsed.neuralVoice === "ja-JP-AoiNeural"
        ? parsed.neuralVoice
        : "ja-JP-NanamiNeural";
    return { ...DEFAULT_VOICE, ...parsed, neuralVoice };
  } catch {
    return { ...DEFAULT_VOICE };
  }
}

export function saveVoice(settings: VoiceSettings) {
  localStorage.setItem(VOICE_KEY, JSON.stringify(settings));
}

export function pickJapaneseFemaleVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  const ja = voices.filter((voice) => voice.lang.toLowerCase().startsWith("ja"));
  const female = ja.find((voice) =>
    /female|女|nanami|haruka|ayumi|sayaka|kyoko|o-ren|google 日本語/i.test(voice.name),
  );
  return female ?? ja[0] ?? null;
}

type SpeakHandle = {
  stop: () => void;
  readonly active: boolean;
};

export function speakText(
  speechJa: string,
  settings: VoiceSettings,
  onMouth: (value: number) => void,
  onNotice?: (message: string) => void,
  emotion: Emotion = "neutral",
): SpeakHandle {
  let stopped = false;
  const phrase = deliveryFor(speechJa, emotion, settings);
  const abort = new AbortController();
  let guard = 0;
  let usingBrowser = false;
  let raf = 0;
  let timer = 0;
  let context: AudioContext | null = null;
  let sourceNode: AudioBufferSourceNode | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    abort.abort();
    clearTimeout(timer);
    clearTimeout(guard);
    cancelAnimationFrame(raf);
    if (usingBrowser) window.speechSynthesis?.cancel();
    try {
      sourceNode?.stop();
    } catch {
      // already stopped
    }
    void context?.close().catch(() => undefined);
    onMouth(0);
  };

  const handle = { stop, get active() { return !stopped; } };

  const runCadence = () => {
    const started = performance.now();
    const beats = syllables(phrase.text, phrase.rate, phrase.pause);
    let i = 0;
    const tick = (now: number) => {
      if (stopped) return;
      const elapsed = now - started;
      while (i < beats.length && elapsed >= beats[i].end) i++;
      if (i >= beats.length) {
        onMouth(0);
        if (settings.muted) stop();
        return;
      }
      const beat = beats[i];
      const t = (elapsed - beat.start) / (beat.end - beat.start);
      onMouth(beat.amplitude * Math.max(0, Math.sin(Math.PI * t)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  const playBuffer = async (blob: Blob, edge: boolean) => {
    if (!context) throw new Error("audio");
    if (context.state === "suspended") await context.resume();
    if (stopped || usingBrowser) return;
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    if (stopped || usingBrowser) return;
    clearTimeout(guard);
    let buffer = decoded;
    if (edge && decoded.numberOfChannels === 1) {
      const samples = tightenPauses(decoded.getChannelData(0), decoded.sampleRate, phrase.pause);
      buffer = context.createBuffer(1, samples.length, decoded.sampleRate);
      buffer.getChannelData(0).set(samples);
    }
    const source = context.createBufferSource();
    sourceNode = source;
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.35;
    source.buffer = buffer;
    if (edge) {
      // A slight deceleration at the end of a statement softens the last
      // syllables. Let the synthesizer carry the rising contour of questions.
      const start = context.currentTime;
      if (!phrase.question && buffer.duration > 0.65) {
        source.playbackRate.setValueAtTime(1, start + buffer.duration - 0.4);
        source.playbackRate.linearRampToValueAtTime(0.974, start + buffer.duration - 0.07);
      }
      const warmth = context.createBiquadFilter();
      warmth.type = "highshelf";
      warmth.frequency.value = 4800;
      warmth.gain.value = phrase.soft ? -3.6 : -1.7;
      source.connect(warmth);
      warmth.connect(analyser);
    } else {
      source.connect(analyser);
    }
    analyser.connect(context.destination);
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      if (stopped) return;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      onMouth(Math.min(1, rms * 5.4));
      raf = requestAnimationFrame(tick);
    };
    source.onended = () => {
      if (!stopped) stop();
    };
    raf = requestAnimationFrame(tick);
    source.start();
  };

  const speakBrowser = () => {
    if (usingBrowser || stopped) return;
    usingBrowser = true;
    clearTimeout(guard);
    if (!window.speechSynthesis) {
      stop();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(phrase.text);
    utterance.lang = "ja-JP";
    utterance.rate = phrase.rate;
    utterance.pitch = phrase.pitch;
    const voice = pickJapaneseFemaleVoice();
    if (voice) utterance.voice = voice;
    utterance.onstart = runCadence;
    utterance.onboundary = () => { if (!stopped) onMouth(0.7); };
    utterance.onend = () => {
      if (!stopped) stop();
    };
    utterance.onerror = () => {
      if (!stopped) stop();
    };
    timer = window.setTimeout(stop, 10000 + phrase.text.length * 350);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  if (settings.muted) {
    runCadence();
    return handle;
  }

  void (async () => {
    try {
      // Start the audio context inside the initiating gesture on mobile.
      context = new AudioContext();
      const custom = Boolean(settings.useCustomTts && settings.ttsEndpoint.trim());
      guard = window.setTimeout(() => {
        abort.abort();
        speakBrowser();
      }, custom ? 24000 : 12000);
      const response = await fetch("/api/tts", {
        signal: abort.signal,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          custom
            ? {
                text: speechJa,
                custom: true,
                endpoint: settings.ttsEndpoint,
                apiKey: settings.ttsKey,
                voice: settings.ttsVoice,
                model: settings.ttsModel,
              }
            : {
                text: phrase.text,
                voice: settings.neuralVoice,
                rate: phrase.rate,
                pitch: phrase.pitch,
              },
        ),
      });
      if (stopped || usingBrowser) return;
      if (!response.ok) throw new Error("tts");
      if (response.headers.get("x-claude-voice-fallback") === "1") {
        onNotice?.("所选日语音色暂时不可用，已改用七海 Nanami 继续朗读。");
      }
      const blob = await response.blob();
      if (stopped) return;
      if (!blob.type.startsWith("audio/") && blob.size < 200) throw new Error("tts");
      if (!usingBrowser) await playBuffer(blob, !custom);
    } catch {
      if (!stopped) speakBrowser();
    }
  })();

  return handle;
}
