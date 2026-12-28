import type { Gesture } from "./interactionContext";
import { extractMemories } from "./memoryExtract";
import { readPlayerJson, setActivePlayerId, writePlayerJson } from "./playerStorage";
import { safeStudyReply } from "./studyLines";

export { setActivePlayerId };
import { DEFAULT_PERSONA, type ChatMessage, type Emotion, type MemoryItem, type Persona } from "./types";

export type LocalState = {
  persona: Persona;
  memories: MemoryItem[];
  messages: ChatMessage[];
};

export function loadLocalState(): LocalState {
  return {
    persona: readPlayerJson("persona", { ...DEFAULT_PERSONA }),
    memories: readPlayerJson("memories", [] as MemoryItem[]),
    messages: readPlayerJson("messages", [] as ChatMessage[]),
  };
}

export function saveLocalState(state: LocalState) {
  writePlayerJson("persona", state.persona);
  writePlayerJson("memories", state.memories.slice(0, 200));
  writePlayerJson("messages", state.messages.slice(-80));
}

export function localChatTurn(input: {
  message: string;
  gesture?: Gesture;
  hour: number;
  state: LocalState;
}): { state: LocalState; reply: string; speechJa: string; emotion: Emotion; remembered: string[] } {
  const message = input.message.trim();
  const now = new Date().toISOString();
  const user: ChatMessage = { id: `local-u-${Date.now()}`, role: "user", content: message, createdAt: now };
  const local = safeStudyReply({
    message,
    gesture: input.gesture,
    persona: input.state.persona,
    hour: input.hour,
    historyCount: input.state.messages.length,
  });
  const remembered: string[] = [];
  const memories = [...input.state.memories];
  if (!input.gesture) {
    for (const content of extractMemories(message)) {
      if (memories.some((item) => item.content === content)) continue;
      const item: MemoryItem = {
        id: `mem-${Date.now()}-${remembered.length}`,
        content,
        source: "auto",
        createdAt: now,
        updatedAt: now,
      };
      memories.unshift(item);
      remembered.push(content);
    }
  }
  const emotion = local.emotion;
  const speechJa = local.speechJa;
  const assistant: ChatMessage = {
    id: `local-a-${Date.now()}`,
    role: "assistant",
    content: local.reply,
    speechJa,
    emotion,
    createdAt: now,
  };
  const state = { persona: input.state.persona, memories, messages: [...input.state.messages, user, assistant] };
  saveLocalState(state);
  return { state, reply: local.reply, speechJa, emotion, remembered };
}
