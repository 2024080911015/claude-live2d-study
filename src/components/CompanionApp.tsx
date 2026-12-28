"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, Sunflower } from "./Icon";
import { useTouch } from "./useTouch";
import { Live2DSample, type LiveStage } from "@/components/Live2DSample";
import { ParticleField } from "@/lib/particles";
import { ClaudeStage } from "@/lib/renderer";
import { resolveTimeOfDay, type TimeMode } from "@/lib/rigMeta";
import { DEFAULT_TUNING, loadTuning, saveTuning, type Tuning } from "@/lib/tuning";
import { DEFAULT_PERSONA, JA_VOICES, type ChatMessage, type Emotion, type MemoryItem, type Persona } from "@/lib/types";
import { loadVoice, saveVoice, speakText, type VoiceSettings } from "@/lib/voice";
import { apiFetch, classifyChatFailure } from "@/lib/api";
import { checkCompliance } from "@/lib/compliance";
import { loadLocalState, localChatTurn, saveLocalState } from "@/lib/localChat";
import { localGuestId, playerKey, setActivePlayerId } from "@/lib/playerStorage";
import {
  AUTH_HINT_ZH,
  BUDGET_HINT_ZH,
  CONCURRENCY_HINT_ZH,
  COMPLIANCE_REFUSAL_JA,
  COMPLIANCE_REFUSAL_ZH,
  INPUT_REFUSAL_JA,
  INPUT_REFUSAL_ZH,
  NETWORK_HINT_ZH,
  QUOTA_HINT_ZH,
} from "@/lib/safetyCopy";
import { checkInputSafety, getIdentityToken, getUserProfile, isToyRuntime, peekCachedPlayerHint } from "@/lib/toyBridge";

type Drawer = "none" | "tuning" | "memory" | "settings";

const TIME_KEY = "time";
const CUSTOM_LIVE2D = Boolean(import.meta.env.VITE_LIVE2D_MODEL?.trim());

const TIME_OPTIONS: Array<[TimeMode, string]> = [
  ["auto", "自动"],
  ["day", "白天"],
  ["dusk", "黄昏"],
  ["night", "夜晚"],
];

const EMOTION_LABEL: Record<Emotion, string> = {
  neutral: "平静",
  happy: "开心",
  shy: "害羞",
  pout: "鼓嘴",
  thinking: "思考",
};

function hintForFailure(kind: ReturnType<typeof classifyChatFailure>): string {
  if (kind === "quota") return QUOTA_HINT_ZH;
  if (kind === "budget") return BUDGET_HINT_ZH;
  if (kind === "concurrency") return CONCURRENCY_HINT_ZH;
  if (kind === "auth") return AUTH_HINT_ZH;
  return NETWORK_HINT_ZH;
}

export function CompanionApp() {
  const stageCanvas = useRef<HTMLCanvasElement>(null);
  const particleCanvas = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<ClaudeStage | null>(null);
  const particlesRef = useRef<ParticleField | null>(null);
  const speakRef = useRef<ReturnType<typeof speakText> | null>(null);
  const mouthRef = useRef(0);
  const messagesRef = useRef<HTMLDivElement>(null);
  const thoughtRef = useRef<HTMLDivElement>(null);
  const puffRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const liveStageRef = useRef<LiveStage | null>(null);
  const live2dRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [drawer, setDrawer] = useState<Drawer>("none");
  const [tuning, setTuning] = useState<Tuning>(loadTuning);
  const [voice, setVoice] = useState<VoiceSettings>(loadVoice);
  const [persona, setPersona] = useState<Persona>(DEFAULT_PERSONA);
  const [draftPersona, setDraftPersona] = useState<Persona>(DEFAULT_PERSONA);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editingText, setEditingText] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [baseEmotion, applyEmotion] = useState<Emotion>("neutral");
  const [timeMode, setTimeMode] = useState<TimeMode>(() => {
    try {
      const saved = localStorage.getItem(playerKey(TIME_KEY));
      return saved === "day" || saved === "dusk" || saved === "night" ? saved : "auto";
    } catch { return "auto"; }
  });
  const [timeOfDay, setTimeOfDay] = useState(() => resolveTimeOfDay(timeMode));
  const [live2d, setLive2d] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [notice, setNotice] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [timeMenu, setTimeMenu] = useState(false);
  const [localMode, setLocalMode] = useState(false);
  const [playerLabel, setPlayerLabel] = useState("");

  const displayName = persona.name.replace(/\s*[（(]Claude[）)]$/i, "") || persona.name;
  const getStage = useCallback(() => live2dRef.current ? liveStageRef.current : stageRef.current, []);
  const brainLabel = localMode ? "本地陪伴模式" : llmConfigured ? "云端陪伴" : "书房本地对话";

  const speak = useCallback(
    (text: string, mood: Emotion = "neutral") => {
      speakRef.current?.stop();
      speakRef.current = speakText(text, voice,
        (value) => { mouthRef.current = value; },
        (message) => setNotice(message), mood,
      );
    },
    [voice],
  );
  useEffect(() => () => speakRef.current?.stop(), []);
  // A reply may arrive after a settings change, including a mute.
  const speakLatest = useRef(speak);
  useEffect(() => { speakLatest.current = speak; }, [speak]);
  const touch = useTouch(getStage, (ja, mood) => {
    if (!busy && !speakRef.current?.active) speak(ja, mood);
  }, ready && drawer === "none" && !timeMenu, live2d);
  const { reaction } = touch;
  const emotion = reaction?.emotion ?? baseEmotion;

  useEffect(() => {
    live2dRef.current = live2d;
    if (ready) {
      if (live2d) stageRef.current?.stop();
      else stageRef.current?.start();
    }
  }, [live2d, ready]);

  useEffect(() => {
    stageRef.current?.setEmotion(emotion);
    const field = particlesRef.current;
    const active = getStage();
    if (!field || !active) return;
    field.emotion = emotion;
    if (emotion === "happy" || reaction) {
      const side = reaction?.zone === "leftCheek" ? -1 : 1;
      const { x, y } = active.headAnchor;
      field.burst(emotion === "happy" ? "heart" : "star", x + side * active.headSize * 0.78, y - 12);
    }
  }, [emotion, reaction, getStage]);

  useEffect(() => {
    window.speechSynthesis?.getVoices();
  }, []);

  useEffect(() => {
    const canvas = stageCanvas.current;
    const particles = particleCanvas.current;
    if (!canvas || !particles) return;
    let stage: ClaudeStage;
    let field: ParticleField;
    try {
      stage = new ClaudeStage(canvas, tuning);
      field = new ParticleField(particles);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "舞台初始化失败");
      return;
    }
    stageRef.current = stage;
    particlesRef.current = field;
    let cancelled = false;
    stage
      .load()
      .then(() => {
        if (cancelled) return;
        stage.start();
        field.start();
        setReady(true);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "素材加载失败");
      });

    const onPointer = (event: PointerEvent) => {
      if (live2dRef.current || !event.isPrimary) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - stage.headAnchor.x) / (rect.width * 0.5);
      const y = (event.clientY - rect.top - stage.headAnchor.y) / (rect.height * 0.58);
      stage.setPointer(x, y);
    };
    const resetGaze = () => stage.setPointer(0, 0);
    const releaseGaze = (event: PointerEvent) => { if (event.pointerType !== "mouse") resetGaze(); };
    window.addEventListener("blur", resetGaze);
    window.addEventListener("pointerup", releaseGaze);
    window.addEventListener("pointercancel", resetGaze);
    document.addEventListener("pointerleave", resetGaze);
    window.addEventListener("pointermove", onPointer);
    window.addEventListener("pointerdown", onPointer);

    // Move the speech bubble with the rig without a React render per frame.
    let raf = 0;
    const place = (el: HTMLDivElement | null, dx: number, dy: number, x: number, y: number) => {
      if (!el) return;
      el.style.left = `${x + dx}px`;
      el.style.top = `${y + dy}px`;
    };
    const follow = () => {
      raf = requestAnimationFrame(follow);
      if (document.hidden) return;
      const active = getStage();
      if (!active) return;
      if (!live2dRef.current) stage.setMouth(mouthRef.current);
      const { x, y } = active.headAnchor;
      const side = active.headSize;
      place(thoughtRef.current, side * 0.95, -side * 0.55, x, y);
      place(puffRef.current, side * 0.86, -18, x, y);
      const bubble = bubbleRef.current;
      if (bubble) {
        const right = x + side * 0.88;
        const fits = right + bubble.offsetWidth + 12 < canvas.clientWidth;
        const left = fits ? right : Math.min(canvas.clientWidth - bubble.offsetWidth - 10, Math.max(10, x - bubble.offsetWidth / 2));
        bubble.classList.toggle("below", !fits);
        place(bubble, 0, 0, left, fits ? y - side * 0.35 : y + side * 0.68);
      }
      field.happyOrigin = { x: x - side * 0.8, y: y - side * 0.42 };
    };
    raf = requestAnimationFrame(follow);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("pointerup", releaseGaze);
      window.removeEventListener("blur", resetGaze);
      window.removeEventListener("pointercancel", resetGaze);
      document.removeEventListener("pointerleave", resetGaze);
      stage.dispose();
      field.stop();
    };
    // tuning is applied in a separate effect after the stage exists
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.setTuning(tuning);
    try { saveTuning(tuning); } catch { /* Storage disabled. */ }
  }, [tuning]);

  useEffect(() => {
    try { saveVoice(voice); } catch { /* Storage disabled. */ }
    if (voice.muted) speakRef.current?.stop();
  }, [voice]);


  useEffect(() => {
    const sync = () => {
      const next = resolveTimeOfDay(timeMode);
      setTimeOfDay(next);
      stageRef.current?.setTimeOfDay(next);
      if (particlesRef.current) particlesRef.current.time = next;
    };
    sync();
    try { localStorage.setItem(playerKey(TIME_KEY), timeMode); } catch { /* Storage disabled. */ }
    const timer = window.setInterval(sync, 30_000);
    return () => window.clearInterval(timer);
  }, [timeMode, ready]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await getIdentityToken();
      const hinted = peekCachedPlayerHint() || localGuestId();
      setActivePlayerId(hinted);
      const profile = await getUserProfile();
      if (!cancelled && profile?.nickname) setPlayerLabel(profile.nickname);
      try {
        const response = await apiFetch("/api/bootstrap");
        const data = (await response.json()) as {
          persona: Persona;
          memories: MemoryItem[];
          messages: ChatMessage[];
          llmConfigured: boolean;
          playerId?: string;
        };
        if (!response.ok) throw new Error("bootstrap");
        if (cancelled) return;
        if (data.playerId) setActivePlayerId(data.playerId);
        setPersona(data.persona);
        setDraftPersona({
          ...data.persona,
          addressAs: profile?.nickname || data.persona.addressAs,
        });
        setMemories(data.memories);
        setMessages(data.messages);
        setLlmConfigured(data.llmConfigured);
        setLocalMode(false);
        setTuning(loadTuning());
        setVoice(loadVoice());
      } catch {
        if (cancelled) return;
        const local = loadLocalState();
        setPersona(local.persona);
        setDraftPersona({ ...local.persona, addressAs: profile?.nickname || local.persona.addressAs });
        setMemories(local.memories);
        setMessages(local.messages);
        setLlmConfigured(false);
        setLocalMode(true);
        setNotice(NETWORK_HINT_ZH);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const gesture = touch.takeGesture();
    touch.cancel();
    setBusy(true);
    setInput("");
    setNotice("");
    const localUser: ChatMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, localUser]);
    applyEmotion("thinking");
    const applyLocal = (hint: string) => {
      const local = localChatTurn({
        message: text,
        gesture,
        hour: new Date().getHours(),
        state: { persona, memories, messages },
      });
      setMessages(local.state.messages);
      setMemories(local.state.memories);
      setLocalMode(true);
      setNotice(hint);
      touch.cancel();
      applyEmotion(local.emotion);
      if (local.speechJa) speakLatest.current(local.speechJa, local.emotion);
    };
    try {
      if (!checkCompliance(text).allowed) {
        const refused: ChatMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: COMPLIANCE_REFUSAL_ZH,
          speechJa: COMPLIANCE_REFUSAL_JA,
          emotion: "shy",
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, refused]);
        applyEmotion("shy");
        speakLatest.current(COMPLIANCE_REFUSAL_JA, "shy");
        return;
      }
      if (isToyRuntime()) {
        const safety = await checkInputSafety(text);
        if (!safety.passed && safety.status !== "rate_limited") {
          const refused: ChatMessage = {
            id: `a-${Date.now()}`,
            role: "assistant",
            content: INPUT_REFUSAL_ZH,
            speechJa: INPUT_REFUSAL_JA,
            emotion: "shy",
            createdAt: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, refused]);
          applyEmotion("shy");
          speakLatest.current(INPUT_REFUSAL_JA, "shy");
          return;
        }
      }
      const response = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          gesture,
          hour: new Date().getHours(),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        reply?: string;
        speech_ja?: string;
        emotion?: Emotion;
        notice?: string;
        memories?: MemoryItem[];
        message?: ChatMessage;
        source?: string;
      };
      if (!response.ok || !data.reply) {
        applyLocal(hintForFailure(classifyChatFailure(response.status, data.code)));
        return;
      }
      const speechJa = data.speech_ja || data.message?.speechJa || "";
      setMessages((prev) => [
        ...prev,
        data.message ?? {
          ...localUser,
          id: `a-${Date.now()}`,
          role: "assistant",
          content: data.reply!,
          speechJa,
        },
      ]);
      if (data.memories) setMemories(data.memories);
      setLocalMode(data.source === "fallback");
      if (data.source === "fallback") setNotice(data.notice || NETWORK_HINT_ZH);
      else if (data.notice) setNotice(data.notice);
      touch.cancel();
      applyEmotion(data.emotion ?? "neutral");
      if (speechJa) speakLatest.current(speechJa, data.emotion ?? "neutral");
    } catch {
      applyLocal(NETWORK_HINT_ZH);
    } finally {
      setBusy(false);
    }
  };

  const savePersona = async () => {
    const payload = isToyRuntime() && playerLabel ? { ...draftPersona, addressAs: playerLabel } : draftPersona;
    const response = await apiFetch("/api/persona", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    if (!response) {
      saveLocalState({ persona: payload, memories, messages });
      setPersona(payload);
      setNotice("人设已保存在本地。");
      return;
    }
    const data = (await response.json()) as { persona?: Persona; error?: string };
    if (data.persona) {
      setPersona(data.persona);
      setDraftPersona(data.persona);
      setNotice("人设已保存。");
    } else {
      setNotice(data.error || "人设保存失败");
    }
  };

  const addMemory = async () => {
    const content = memoryDraft.trim();
    if (content.length < 2) return;
    const response = await apiFetch("/api/memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    }).catch(() => null);
    if (!response) return;
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
    setMemoryDraft("");
  };

  const updateMemory = async (id: string) => {
    const response = await apiFetch("/api/memory", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, content: editingText }),
    }).catch(() => null);
    if (!response) return;
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
    setEditingId("");
  };

  const removeMemory = async (id: string) => {
    const response = await apiFetch(`/api/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!response) return;
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
  };

  const clearHistory = async () => {
    const response = await apiFetch("/api/history", { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      setNotice("对话记录清空失败，请稍后再试。");
      return;
    }
    setMessages([]);
    setHistoryOpen(false);
  };

  const slider = (key: keyof Tuning, label: string, min: number, max: number, step: number) => (
    <label className="slider">
      <span>
        {label}
        <em>{tuning[key].toFixed(2)}</em>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={tuning[key]}
        onChange={(event) => setTuning((prev) => ({ ...prev, [key]: Number(event.target.value) }))}
      />
    </label>
  );

  const visibleMessages = useMemo(() => messages.slice(-30), [messages]);
  // When collapsed show ONLY the latest Claude reply, from its first line.
  // The user's own lines stay hidden until "聊天记录" is expanded. While a new message is
  // waiting for its answer (last message is from the user) keep showing the previous reply.
  const collapsedKeepId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      if (visibleMessages[i].role === "assistant") return visibleMessages[i].id;
    }
    return null; // no reply yet: fall back to showing the latest user line
  }, [visibleMessages]);

  useEffect(() => {
    const box = messagesRef.current;
    if (!box) return;
    const collapsed = !historyOpen;
    // Collapsed view starts at the first line of the latest reply; otherwise show the newest message.
    box.scrollTop = collapsed ? 0 : box.scrollHeight;
  }, [visibleMessages, busy, voice.showJapanese, historyOpen]);

  return (
    <main className={`app time-${timeOfDay}`} {...touch.handlers}>
      <canvas aria-label="克劳德互动舞台，可拍头、抚摸头发、轻捏脸颊或拍肩" ref={stageCanvas} className={`stage-canvas ${live2d ? "is-hidden" : ""}`} />
      <canvas ref={particleCanvas} className="particle-canvas" />
      {live2d ? <Live2DSample mouthRef={mouthRef} stageRef={liveStageRef} tuning={tuning}
        timeOfDay={timeOfDay} emotion={emotion} onClose={() => setLive2d(false)} /> : null}

      {!ready && !loadError ? <div className="boot">正在点亮书房…</div> : null}
      {loadError ? <div className="boot error">{loadError}</div> : null}

      {reaction ? (
        <div className="touch-bubble" role="status" ref={bubbleRef} data-gesture={reaction.gesture} data-zone={reaction.zone}>
          {reaction.zh}
          {voice.showJapanese && <small lang="ja">{reaction.ja}</small>}
        </div>
      ) : emotion === "thinking" ? (
        <div ref={thoughtRef} className="thought"><span /><span /><b>……</b></div>
      ) : emotion === "pout" ? (
        <div ref={puffRef} className="puff">哼</div>
      ) : null}

      <header className="topbar">
        <div className="brand">
          <Sunflower />
          <div>
            <h1>{displayName}的书房</h1>
            <p className="eyebrow">CLAUDE’S STUDY</p>
          </div>
        </div>
        <div className="top-actions">
          <div className="pills desktop-only" role="group" aria-label="时段">
            {TIME_OPTIONS.map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={"time-" + mode}
                className={timeMode === mode ? "active" : ""}
                onClick={() => setTimeMode(mode)}
              >
                <Icon name={mode} size={16} />{label}
              </button>
            ))}
          </div>
          <div className="time-menu-wrap mobile-only">
            <button
              type="button"
              className={"compact-btn" + (timeMenu ? " active" : "")}
              aria-label="选择时段"
              aria-haspopup="menu"
              aria-expanded={timeMenu}
              data-testid="time-menu"
              onClick={() => setTimeMenu((value) => !value)}
            >
              <Icon name={timeMode} /> <span>{TIME_OPTIONS.find(([mode]) => mode === timeMode)?.[1]}</span>
            </button>
            {timeMenu ? (
              <div className="time-menu" role="menu">
                {TIME_OPTIONS.map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="menuitemradio"
                    data-testid={"menu-" + mode}
                    aria-checked={timeMode === mode}
                    className={timeMode === mode ? "active" : ""}
                    onClick={() => {
                      setTimeMode(mode);
                      setTimeMenu(false);
                    }}
                  >
                    <Icon name={mode} /> {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {CUSTOM_LIVE2D ? (
          <button type="button" className={"desktop-only" + (live2d ? " active" : "")} onClick={() => setLive2d((value) => !value)}>
            <Icon name="model" />{live2d ? "返回书房" : "Live2D"}
          </button>
          ) : null}
          <button type="button" className="compact-btn" aria-label="动作" data-testid="open-tuning" onClick={() => setDrawer("tuning")}>
            <Icon name="sliders" /><span>动作</span>
          </button>
          <button type="button" className="compact-btn" aria-label="记忆" data-testid="open-memory" onClick={() => setDrawer("memory")}>
            <Icon name="memory" /><span>记忆</span>
          </button>
          <button type="button" className="compact-btn" aria-label="设置" data-testid="open-settings" onClick={() => setDrawer("settings")}>
            <Icon name="settings" /><span>设置</span>
          </button>
        </div>
      </header>
      {timeMenu ? <button type="button" className="menu-scrim" aria-label="关闭时段菜单" onClick={() => setTimeMenu(false)} /> : null}

      <section className={"chat-dock" + (historyOpen ? " history-open" : "")}>
        <div className="quick-actions" role="group" aria-label="与角色互动">
          <button type="button" title="也可以直接轻拍头顶，按住左右滑动来摸头" data-testid="pat" aria-pressed={reaction?.zone === "head"} onClick={() => touch.trigger("head")}>
            <Icon name="pat" />拍拍头
          </button>
          <button type="button" title="按住任一侧脸颊轻轻拖动，松手回弹" data-testid="pinch" aria-pressed={reaction?.gesture === "pinch"} onClick={() => touch.trigger("rightCheek")}>
            <Icon name="pinch" />捏捏脸
          </button>
          <button type="button" title="也可以直接点一下肩膀" data-testid="shoulder" aria-pressed={reaction?.zone === "shoulder"} onClick={() => touch.trigger("shoulder")}>
            <Icon name="shoulder" />拍拍肩
          </button>
        </div>
        <div className="chat-meta">
          <h2>{historyOpen ? "聊天记录" : displayName}</h2>
          <span className="emotion-tag">{EMOTION_LABEL[emotion]}</span>
          <span className="mode-hint" data-testid="mode-hint">{brainLabel}</span>
          <div className="chat-tools">
            <button type="button" aria-label={voice.muted ? "打开声音" : "静音"} title={voice.muted ? "打开声音" : "静音"}
              onClick={() => {
                if (!voice.muted) speakRef.current?.stop();
                setVoice((prev) => ({ ...prev, muted: !prev.muted }));
              }}>
              <Icon name={voice.muted ? "mute" : "sound"} />
            </button>
            {visibleMessages.length > 0 && (
              <button type="button" title="停止朗读" aria-label="停止朗读" onClick={() => speakRef.current?.stop()}><Icon name="stop" /></button>
            )}
            <button type="button" data-testid="toggle-ja" aria-pressed={voice.showJapanese} aria-label="日语字幕"
              title={voice.showJapanese ? "隐藏日语字幕" : "显示日语字幕"}
              onClick={() => setVoice((prev) => ({ ...prev, showJapanese: !prev.showJapanese }))}>
              <Icon name="captions" size={19} />
            </button>
            <button type="button" className="history-toggle" data-testid="toggle-history" aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((value) => !value)}>
              <Icon name={historyOpen ? "close" : "history"} size={16} />{historyOpen ? "收起记录" : "聊天记录"}
            </button>
          </div>
        </div>
        <div className="messages" data-testid="messages" ref={messagesRef}>
          {visibleMessages.length === 0 ? (
            historyOpen ? <p className="empty">还没有聊天记录。</p> : (
              <article className="assistant greeting">
                <p>哼，你来啦。拍拍头，或是捏捏脸？轻一点哦。才不是特意为你留着座位。</p>
                {voice.showJapanese && <p className="speech-ja" lang="ja">いらっしゃい。頭をなでる？ ほっぺでもいいよ。そっとね。べ、別に待っていたわけじゃありません。</p>}
              </article>
            )
          ) : (
            visibleMessages.map((message, index) => {
              const keep =
                collapsedKeepId === null
                  ? index === visibleMessages.length - 1
                  : message.id === collapsedKeepId;
              return (
              <article
                key={message.id}
                className={message.role + (keep ? "" : " older")}
              >
                <strong>{message.role === "user" ? persona.addressAs : persona.name}</strong>
                <p>{message.content}</p>
                {message.role === "assistant" && voice.showJapanese && message.speechJa ? (
                  <p className="speech-ja" data-testid="speech-ja">
                    {message.speechJa}
                  </p>
                ) : null}
                {message.role === "assistant" && message.speechJa ? (
                  <button type="button" className="replay" onClick={() => speak(message.speechJa || "", message.emotion ?? "neutral")}>
                    再听一次
                  </button>
                ) : null}
              </article>
              );
            })
          )}
        </div>
        {notice ? <p className="notice">{notice}</p> : null}
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <input
            data-testid="chat-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            aria-label="对话内容" placeholder={`对${displayName}说点什么…`}
            maxLength={2000}
          />
          <button type="submit" data-testid="chat-send" disabled={busy}>
            {busy ? "思索中" : "发送"}<Icon name="send" size={17} />
          </button>
        </form>
      </section>

      {drawer !== "none" ? <button type="button" className="scrim" aria-label="关闭面板" onClick={() => setDrawer("none")} /> : null}

      <aside className={`drawer ${drawer === "tuning" ? "open" : ""}`} data-testid="tuning-drawer">
        <div className="drawer-head">
          <h2>动作微调</h2>
          <button type="button" onClick={() => setDrawer("none")}>
            关闭
          </button>
        </div>
        <p className="tip">轻拍头顶，按住或来回滑动就能摸头。左右脸颊都可以轻轻拉动，松手后会回弹。也可以点一下肩膀。</p>
        {slider("scale", "大小", 0.7, 1.35, 0.01)}
        {slider("offsetX", "水平位置", -1, 1, 0.01)}
        {slider("offsetY", "垂直位置", -1, 1, 0.01)}
        {slider("gaze", "视线跟随灵敏度", 0, 2, 0.01)}
        {slider("mouth", "嘴巴张合程度", 0, 1.6, 0.01)}
        {slider("head", "头部旋转角度", 0, 2, 0.01)}
        {slider("blink", "眨眼速度", 0.4, 2, 0.01)}
        {slider("breath", "呼吸与身体晃动幅度", 0, 2, 0.01)}
        <button
          type="button"
          className="ghost"
          onClick={() => setTuning({ ...DEFAULT_TUNING })}
        >
          恢复默认
        </button>
        <h3>情绪试演</h3>
        <div className="emotion-row">
          {(Object.keys(EMOTION_LABEL) as Emotion[]).map((item) => (
            <button key={item} type="button" data-testid={`emotion-${item}`} onClick={() => applyEmotion(item)}>
              {EMOTION_LABEL[item]}
            </button>
          ))}
        </div>
      </aside>

      <aside className={`drawer ${drawer === "memory" ? "open" : ""}`} data-testid="memory-drawer">
        <div className="drawer-head">
          <h2>人设与记忆</h2>
          <button type="button" onClick={() => setDrawer("none")}>
            关闭
          </button>
        </div>
        <label>
          名字
          <input value={draftPersona.name} onChange={(event) => setDraftPersona({ ...draftPersona, name: event.target.value })} />
        </label>
        <label>
          性格
          <textarea value={draftPersona.personality} onChange={(event) => setDraftPersona({ ...draftPersona, personality: event.target.value })} />
        </label>
        <label>
          喜好
          <input value={draftPersona.likes} onChange={(event) => setDraftPersona({ ...draftPersona, likes: event.target.value })} />
        </label>
        {isToyRuntime() ? (
          <p className="hint">称呼使用 B 站昵称{playerLabel ? `「${playerLabel}」` : ""}，不支持自建昵称或头像。</p>
        ) : (
        <label>
          如何称呼你
          <input value={draftPersona.addressAs} onChange={(event) => setDraftPersona({ ...draftPersona, addressAs: event.target.value })} />
        </label>
        )}
        <label>
          自定义系统提示
          <textarea value={draftPersona.systemPrompt} onChange={(event) => setDraftPersona({ ...draftPersona, systemPrompt: event.target.value })} />
        </label>
        <button type="button" onClick={() => void savePersona()}>
          保存人设
        </button>
        <h3>独立记忆库</h3>
        <div className="memory-add">
          <input
            data-testid="memory-input"
            value={memoryDraft}
            onChange={(event) => setMemoryDraft(event.target.value)}
            placeholder="写下一条要记住的事"
          />
          <button type="button" data-testid="memory-add" onClick={() => void addMemory()}>
            添加
          </button>
        </div>
        <ul className="memory-list">
          {memories.map((item) => (
            <li key={item.id}>
              {editingId === item.id ? (
                <>
                  <input value={editingText} onChange={(event) => setEditingText(event.target.value)} />
                  <button type="button" onClick={() => void updateMemory(item.id)}>
                    保存
                  </button>
                </>
              ) : (
                <>
                  <p>{item.content}</p>
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditingText(item.content);
                      }}
                    >
                      编辑
                    </button>
                    <button type="button" onClick={() => void removeMemory(item.id)}>
                      删除
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="ghost" onClick={() => { if (window.confirm("确定清空所有对话记录吗？")) void clearHistory(); }}>
          清空对话记录
        </button>
      </aside>

      <aside className={`drawer ${drawer === "settings" ? "open" : ""}`} data-testid="settings-drawer">
        <div className="drawer-head">
          <h2>声音与陪伴</h2>
          <button type="button" onClick={() => setDrawer("none")}>
            关闭
          </button>
        </div>
        {CUSTOM_LIVE2D ? (
        <div className="mobile-only settings-live2d">
          <button type="button" className={live2d ? "active" : ""} onClick={() => { setLive2d((value) => !value); setDrawer("none"); }}>
            {live2d ? "返回克劳德舞台" : "打开 Live2D"}
          </button>
        </div>
        ) : null}
        <label className="check">
          <input type="checkbox" checked={voice.muted} onChange={(event) => setVoice({ ...voice, muted: event.target.checked })} />
          静音（仍保留嘴型）
        </label>
        <div className="voice-preview">
          <div className="emotion-row" role="group" aria-label="配音语气">
            {([["natural", "自然"], ["soft", "轻柔"], ["bright", "轻快"]] as const).map(([id, label]) => (
              <button type="button" key={id} aria-pressed={voice.delivery === id}
                className={voice.delivery === id ? "active" : ""} data-testid={"delivery-" + id}
                onClick={() => setVoice((prev) => ({ ...prev, delivery: id }))}>{label}</button>
            ))}
          </div>
          <p className="hint">说话时会随表情调整语速、音调和停顿。</p>
          <div className="emotion-row">
            <button type="button" data-testid="voice-preview" disabled={voice.muted}
              onClick={() => speak("おかえり。今日は、どんな一日だった？")}>
              <Icon name="sound" size={16} />试听
            </button>
            <button type="button" onClick={() => speakRef.current?.stop()}><Icon name="stop" size={16} />停止</button>
            {voice.muted && <small>请先取消静音</small>}
          </div>
        </div>
        <label className="slider">
          <span>
            语速<em>{voice.rate.toFixed(2)}</em>
          </span>
          <input type="range" min={0.6} max={1.4} step={0.01} value={voice.rate} onChange={(event) => setVoice({ ...voice, rate: Number(event.target.value) })} />
        </label>
        <label className="slider">
          <span>
            音调<em>{voice.pitch.toFixed(2)}</em>
          </span>
          <input type="range" min={0.6} max={1.5} step={0.01} value={voice.pitch} onChange={(event) => setVoice({ ...voice, pitch: Number(event.target.value) })} />
        </label>
        <label>
          日语女声
          <select
            data-testid="ja-voice"
            value={voice.neuralVoice}
            onChange={(event) =>
              setVoice({
                ...voice,
                neuralVoice: event.target.value as VoiceSettings["neuralVoice"],
              })
            }
          >
            {JA_VOICES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">默认由七海 Nanami 朗读日语台词。真夕与葵若暂时无法合成，会自动改用七海。语音服务整体不可用时，才使用浏览器的日语女声。</p>
        <label className="check">
          <input
            type="checkbox"
            checked={voice.showJapanese}
            onChange={(event) => setVoice({ ...voice, showJapanese: event.target.checked })}
          />
          在对话下方显示日语字幕
        </label>
        <h3>对话模型</h3>
        <p className="hint">对话统一走书房云端模型，无需也不能填写 API Key 或接口地址。云端不可用时会自动改用本地陪伴。</p>
        <p className="hint">当前：{brainLabel}</p>
      </aside>
    </main>
  );
}
