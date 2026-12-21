import type { JaVoiceId } from "./types";

export type VoiceSettings = {
  muted: boolean;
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
};

export function speakText(
  speechJa: string,
  settings: VoiceSettings,
  onMouth: (value: number) => void,
  onNotice?: (message: string) => void,
): SpeakHandle {
  let stopped = false;
  let raf = 0;
  let context: AudioContext | null = null;
  let sourceNode: AudioBufferSourceNode | null = null;

  const stop = () => {
    stopped = true;
    cancelAnimationFrame(raf);
    window.speechSynthesis?.cancel();
    try {
      sourceNode?.stop();
    } catch {
      // already stopped
    }
    void context?.close().catch(() => undefined);
    onMouth(0);
  };

  const runCadence = () => {
    const started = performance.now();
    const tick = (now: number) => {
      if (stopped) return;
      const t = (now - started) / 1000;
      const syllable = Math.abs(Math.sin(t * 10.4)) * 0.55 + Math.abs(Math.sin(t * 16.1)) * 0.32;
      const pause = Math.sin(t * 2.2) > 0.84 ? 0.12 : 1;
      onMouth(Math.min(1, syllable * pause));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  const playBuffer = async (blob: Blob) => {
    context = new AudioContext();
    if (context.state === "suspended") await context.resume();
    const bytes = await blob.arrayBuffer();
    const decoded = await context.decodeAudioData(bytes.slice(0));
    if (stopped) return;
    const source = context.createBufferSource();
    sourceNode = source;
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.35;
    source.buffer = decoded;
    source.connect(analyser);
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
    if (!window.speechSynthesis) {
      onMouth(0);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(speechJa);
    utterance.lang = "ja-JP";
    utterance.rate = settings.rate;
    utterance.pitch = settings.pitch;
    const voice = pickJapaneseFemaleVoice();
    if (voice) utterance.voice = voice;
    utterance.onboundary = () => onMouth(0.85);
    utterance.onend = () => {
      if (!stopped) stop();
    };
    utterance.onerror = () => {
      if (!stopped) stop();
    };
    runCadence();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  if (settings.muted) {
    runCadence();
    window.setTimeout(() => {
      if (!stopped) stop();
    }, Math.min(9000, 900 + speechJa.length * 110));
    return { stop };
  }

  void (async () => {
    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          settings.useCustomTts && settings.ttsEndpoint.trim()
            ? {
                text: speechJa,
                custom: true,
                endpoint: settings.ttsEndpoint,
                apiKey: settings.ttsKey,
                voice: settings.ttsVoice,
                model: settings.ttsModel,
              }
            : {
                text: speechJa,
                voice: settings.neuralVoice,
                rate: settings.rate,
                pitch: settings.pitch,
              },
        ),
      });
      if (!response.ok) throw new Error("tts");
      if (response.headers.get("x-claude-voice-fallback") === "1") {
        onNotice?.("所选日语音色暂时不可用，已改用七海 Nanami 继续朗读。");
      }
      const blob = await response.blob();
      if (stopped) return;
      if (!blob.type.startsWith("audio/") && blob.size < 200) throw new Error("tts");
      await playBuffer(blob);
    } catch {
      if (!stopped) speakBrowser();
    }
  })();

  return { stop };
}
