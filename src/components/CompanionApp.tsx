"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Live2DSample } from "@/components/Live2DSample";
import { ParticleField } from "@/lib/particles";
import { ClaudeStage } from "@/lib/renderer";
import { resolveTimeOfDay, type TimeMode } from "@/lib/rigMeta";
import { DEFAULT_TUNING, loadTuning, saveTuning, type Tuning } from "@/lib/tuning";
import { DEFAULT_PERSONA, JA_VOICES, type ChatMessage, type Emotion, type MemoryItem, type Persona } from "@/lib/types";
import { DEFAULT_VOICE, loadVoice, saveVoice, speakText, type VoiceSettings } from "@/lib/voice";

type Drawer = "none" | "tuning" | "memory" | "settings";

type ApiSettings = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

const API_KEY = "claude-companion-api";
const TIME_KEY = "claude-companion-time";

const EMOTION_LABEL: Record<Emotion, string> = {
  neutral: "待机",
  happy: "开心",
  shy: "害羞",
  pout: "不高兴",
  thinking: "思考",
};

function loadApi(): ApiSettings {
  try {
    const raw = localStorage.getItem(API_KEY);
    if (!raw) return { apiKey: "", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" };
    return { apiKey: "", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", ...JSON.parse(raw) };
  } catch {
    return { apiKey: "", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" };
  }
}

export function CompanionApp() {
  const stageCanvas = useRef<HTMLCanvasElement>(null);
  const particleCanvas = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<ClaudeStage | null>(null);
  const particlesRef = useRef<ParticleField | null>(null);
  const speakRef = useRef<{ stop: () => void } | null>(null);
  const mouthRef = useRef(0);
  const messagesRef = useRef<HTMLDivElement>(null);
  const blushRef = useRef<HTMLDivElement>(null);
  const thoughtRef = useRef<HTMLDivElement>(null);
  const puffRef = useRef<HTMLDivElement>(null);
  // Mouth opening for the optional Live2D sample; kept in a ref so 60fps lip-sync never re-renders React.
  const live2dMouthRef = useRef(0);
  const live2dRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [drawer, setDrawer] = useState<Drawer>("none");
  const [tuning, setTuning] = useState<Tuning>(DEFAULT_TUNING);
  const [voice, setVoice] = useState<VoiceSettings>(DEFAULT_VOICE);
  const [api, setApi] = useState<ApiSettings>({ apiKey: "", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" });
  const [persona, setPersona] = useState<Persona>(DEFAULT_PERSONA);
  const [draftPersona, setDraftPersona] = useState<Persona>(DEFAULT_PERSONA);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editingText, setEditingText] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [emotion, setEmotion] = useState<Emotion>("neutral");
  const [timeMode, setTimeMode] = useState<TimeMode>("auto");
  const [timeOfDay, setTimeOfDay] = useState(resolveTimeOfDay("auto"));
  const [live2d, setLive2d] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    live2dRef.current = live2d;
    if (!live2d) live2dMouthRef.current = 0;
  }, [live2d]);

  const brainLabel = api.apiKey || llmConfigured ? "已连接模型" : "书房本地对话";

  const applyEmotion = useCallback((next: Emotion) => {
    setEmotion(next);
    stageRef.current?.setEmotion(next);
    if (particlesRef.current) particlesRef.current.emotion = next;
    if (next === "happy") {
      const anchor = stageRef.current?.headAnchor;
      particlesRef.current?.burst("heart", anchor?.x ?? window.innerWidth * 0.5, (anchor?.y ?? 180) + 20);
      particlesRef.current?.burst("star", (anchor?.x ?? window.innerWidth * 0.5) + 24, anchor?.y ?? 180);
    }
  }, []);

  useEffect(() => {
    setTuning(loadTuning());
    setVoice(loadVoice());
    setApi(loadApi());
    const savedTime = localStorage.getItem(TIME_KEY) as TimeMode | null;
    if (savedTime === "auto" || savedTime === "day" || savedTime === "dusk" || savedTime === "night") {
      setTimeMode(savedTime);
    }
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
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      stage.setPointer(x, y);
    };
    window.addEventListener("pointermove", onPointer);
    window.addEventListener("pointerdown", onPointer);

    // Follow the head anchor by writing DOM styles directly (no React state), so the
    // blush / thought / puff overlays track the character without re-rendering the app every frame.
    let raf = 0;
    const place = (el: HTMLDivElement | null, dx: number, dy: number, x: number, y: number) => {
      if (!el) return;
      el.style.left = `${x + dx}px`;
      el.style.top = `${y + dy}px`;
    };
    const follow = () => {
      raf = requestAnimationFrame(follow);
      if (document.hidden) return;
      stage.setMouth(mouthRef.current);
      const { x, y } = stage.headAnchor;
      place(blushRef.current, 0, 0, x, y);
      place(thoughtRef.current, 36, -78, x, y);
      place(puffRef.current, 48, -18, x, y);
    };
    raf = requestAnimationFrame(follow);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
      stage.stop();
      field.stop();
    };
    // tuning is applied in a separate effect after the stage exists
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.setTuning(tuning);
    saveTuning(tuning);
  }, [tuning]);

  useEffect(() => {
    saveVoice(voice);
  }, [voice]);

  useEffect(() => {
    localStorage.setItem(API_KEY, JSON.stringify(api));
  }, [api]);

  useEffect(() => {
    const sync = () => {
      const next = resolveTimeOfDay(timeMode);
      setTimeOfDay(next);
      stageRef.current?.setTimeOfDay(next);
      if (particlesRef.current) particlesRef.current.time = next;
    };
    sync();
    localStorage.setItem(TIME_KEY, timeMode);
    const timer = window.setInterval(sync, 30_000);
    return () => window.clearInterval(timer);
  }, [timeMode, ready]);

  useEffect(() => {
    void fetch("/api/bootstrap")
      .then((response) => response.json())
      .then((data: { persona: Persona; memories: MemoryItem[]; messages: ChatMessage[]; llmConfigured: boolean }) => {
        setPersona(data.persona);
        setDraftPersona(data.persona);
        setMemories(data.memories);
        setMessages(data.messages);
        setLlmConfigured(data.llmConfigured);
      })
      .catch(() => setNotice("记忆库暂时读不到，对话仍可继续。"));
  }, []);

  const speak = useCallback(
    (text: string) => {
      speakRef.current?.stop();
      speakRef.current = speakText(
        text,
        voice,
        (value) => {
          mouthRef.current = value;
          if (live2dRef.current) live2dMouthRef.current = value;
        },
        (message) => setNotice(message),
      );
    },
    [voice],
  );

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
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
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          hour: new Date().getHours(),
          apiKey: api.apiKey,
          baseUrl: api.baseUrl,
          model: api.model,
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        reply?: string;
        speech_ja?: string;
        emotion?: Emotion;
        notice?: string;
        memories?: MemoryItem[];
        message?: ChatMessage;
      };
      if (!response.ok || !data.reply) throw new Error(data.error || "对话失败");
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
      if (data.notice) setNotice(data.notice);
      applyEmotion(data.emotion ?? "neutral");
      if (speechJa) speak(speechJa);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "对话失败");
      applyEmotion("pout");
    } finally {
      setBusy(false);
    }
  };

  const savePersona = async () => {
    const response = await fetch("/api/persona", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draftPersona),
    });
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
    const response = await fetch("/api/memory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
    setMemoryDraft("");
  };

  const updateMemory = async (id: string) => {
    const response = await fetch("/api/memory", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, content: editingText }),
    });
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
    setEditingId("");
  };

  const removeMemory = async (id: string) => {
    const response = await fetch(`/api/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const data = (await response.json()) as { memories?: MemoryItem[] };
    if (data.memories) setMemories(data.memories);
  };

  const clearHistory = async () => {
    await fetch("/api/history", { method: "DELETE" });
    setMessages([]);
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

  useEffect(() => {
    const box = messagesRef.current;
    if (!box) return;
    box.scrollTop = box.scrollHeight;
  }, [visibleMessages, busy, voice.showJapanese]);

  return (
    <main className={`app time-${timeOfDay}`}>
      <canvas ref={stageCanvas} className={`stage-canvas ${live2d ? "is-hidden" : ""}`} />
      <canvas ref={particleCanvas} className="particle-canvas" />
      {live2d ? <Live2DSample mouthRef={live2dMouthRef} /> : null}

      {!ready && !loadError ? <div className="boot">正在点亮书房…</div> : null}
      {loadError ? <div className="boot error">{loadError}</div> : null}

      {emotion === "shy" ? (
        <div ref={blushRef} className="blush" style={{ left: stageRef.current?.headAnchor.x ?? 0, top: stageRef.current?.headAnchor.y ?? 0 }} />
      ) : null}
      {emotion === "thinking" ? (
        <div
          ref={thoughtRef}
          className="thought"
          style={{ left: (stageRef.current?.headAnchor.x ?? 0) + 36, top: (stageRef.current?.headAnchor.y ?? 0) - 78 }}
        >
          <span />
          <span />
          <b>……</b>
        </div>
      ) : null}
      {emotion === "pout" ? (
        <div ref={puffRef} className="puff" style={{ left: (stageRef.current?.headAnchor.x ?? 0) + 48, top: (stageRef.current?.headAnchor.y ?? 0) - 18 }}>
          哼
        </div>
      ) : null}

      <header className="topbar">
        <div>
          <p className="eyebrow">专属书房</p>
          <h1>{persona.name}</h1>
        </div>
        <div className="top-actions">
          <div className="pills" role="group" aria-label="时段">
            {(
              [
                ["auto", "自动"],
                ["day", "白天"],
                ["dusk", "黄昏"],
                ["night", "夜晚"],
              ] as Array<[TimeMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`time-${mode}`}
                className={timeMode === mode ? "active" : ""}
                onClick={() => setTimeMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className={live2d ? "active" : ""} onClick={() => setLive2d((value) => !value)}>
            {live2d ? "克劳德舞台" : "Live2D 示例"}
          </button>
          <button type="button" data-testid="open-tuning" onClick={() => setDrawer("tuning")}>
            动作
          </button>
          <button type="button" data-testid="open-memory" onClick={() => setDrawer("memory")}>
            记忆
          </button>
          <button type="button" data-testid="open-settings" onClick={() => setDrawer("settings")}>
            设置
          </button>
        </div>
      </header>

      <section className="chat-dock">
        <div className="chat-meta">
          <span>{EMOTION_LABEL[emotion]}</span>
          <span>{brainLabel}</span>
          <button
            type="button"
            data-testid="toggle-ja"
            className={voice.showJapanese ? "active" : ""}
            onClick={() => setVoice((prev) => ({ ...prev, showJapanese: !prev.showJapanese }))}
          >
            {voice.showJapanese ? "隐藏日语字幕" : "显示日语字幕"}
          </button>
          <button type="button" onClick={() => speakRef.current?.stop()}>
            停止朗读
          </button>
        </div>
        <div className="messages" data-testid="messages" ref={messagesRef}>
          {visibleMessages.length === 0 ? (
            <p className="empty">和克劳德说句话吧。她会记住你，也会用表情回应你。</p>
          ) : (
            visibleMessages.map((message) => (
              <article key={message.id} className={message.role}>
                <strong>{message.role === "user" ? persona.addressAs : persona.name}</strong>
                <p>{message.content}</p>
                {message.role === "assistant" && voice.showJapanese && message.speechJa ? (
                  <p className="speech-ja" data-testid="speech-ja">
                    {message.speechJa}
                  </p>
                ) : null}
                {message.role === "assistant" && message.speechJa ? (
                  <button type="button" className="replay" onClick={() => speak(message.speechJa || "")}>
                    再听一次
                  </button>
                ) : null}
              </article>
            ))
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
            placeholder={`对${persona.name}说点什么…`}
            maxLength={2000}
          />
          <button type="submit" data-testid="chat-send" disabled={busy}>
            {busy ? "思索中" : "送出"}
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
        <label>
          如何称呼你
          <input value={draftPersona.addressAs} onChange={(event) => setDraftPersona({ ...draftPersona, addressAs: event.target.value })} />
        </label>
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
        <button type="button" className="ghost" onClick={() => void clearHistory()}>
          清空今日对话
        </button>
      </aside>

      <aside className={`drawer ${drawer === "settings" ? "open" : ""}`} data-testid="settings-drawer">
        <div className="drawer-head">
          <h2>声音与模型</h2>
          <button type="button" onClick={() => setDrawer("none")}>
            关闭
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={voice.muted} onChange={(event) => setVoice({ ...voice, muted: event.target.checked })} />
          静音（仍保留嘴型）
        </label>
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
        <label className="check">
          <input
            type="checkbox"
            checked={voice.useCustomTts}
            onChange={(event) => setVoice({ ...voice, useCustomTts: event.target.checked })}
          />
          改用自定义语音接口（Irodori / VOICEVOX / OpenAI TTS）
        </label>
        <label>
          语音接口地址
          <input
            value={voice.ttsEndpoint}
            onChange={(event) => setVoice({ ...voice, ttsEndpoint: event.target.value })}
            placeholder="https://api.openai.com/v1/audio/speech"
          />
        </label>
        <label>
          语音密钥
          <input type="password" value={voice.ttsKey} onChange={(event) => setVoice({ ...voice, ttsKey: event.target.value })} />
        </label>
        <label>
          音色 / 模型
          <input value={voice.ttsVoice} onChange={(event) => setVoice({ ...voice, ttsVoice: event.target.value })} />
          <input value={voice.ttsModel} onChange={(event) => setVoice({ ...voice, ttsModel: event.target.value })} />
        </label>
        <h3>对话模型</h3>
        <p className="hint">未填写密钥时，会使用书房本地对话，并继续读写独立记忆库。密钥只保存在这台浏览器里。</p>
        <label>
          API Key
          <input type="password" value={api.apiKey} onChange={(event) => setApi({ ...api, apiKey: event.target.value })} />
        </label>
        <label>
          接口地址
          <input value={api.baseUrl} onChange={(event) => setApi({ ...api, baseUrl: event.target.value })} />
        </label>
        <label>
          模型名
          <input value={api.model} onChange={(event) => setApi({ ...api, model: event.target.value })} />
        </label>
      </aside>
    </main>
  );
}
