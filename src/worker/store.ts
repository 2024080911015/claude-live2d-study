import { DEFAULT_PERSONA, type ChatMessage, type Emotion, type MemoryItem, type Persona } from "../lib/types";

type PersonaRow = {
  name: string;
  personality: string;
  likes: string;
  address_as: string;
  system_prompt: string;
};

type MemoryRow = {
  id: string;
  content: string;
  source: string;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  role: "user" | "assistant";
  content: string;
  speech_ja: string | null;
  emotion: string | null;
  created_at: string;
};

function iso(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export async function getPersona(db: D1Database, owner: string): Promise<Persona> {
  const row = await db
    .prepare("SELECT name, personality, likes, address_as, system_prompt FROM personas WHERE owner = ?")
    .bind(owner)
    .first<PersonaRow>();
  if (!row) return { ...DEFAULT_PERSONA };
  return {
    name: row.name,
    personality: row.personality,
    likes: row.likes,
    addressAs: row.address_as,
    systemPrompt: row.system_prompt,
  };
}

export async function savePersona(db: D1Database, owner: string, persona: Persona): Promise<Persona> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO personas (owner, name, personality, likes, address_as, system_prompt, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner) DO UPDATE SET
         name = excluded.name,
         personality = excluded.personality,
         likes = excluded.likes,
         address_as = excluded.address_as,
         system_prompt = excluded.system_prompt,
         updated_at = excluded.updated_at`,
    )
    .bind(owner, persona.name, persona.personality, persona.likes, persona.addressAs, persona.systemPrompt, now)
    .run();
  return persona;
}

export async function listMemories(db: D1Database, owner: string): Promise<MemoryItem[]> {
  const { results } = await db
    .prepare("SELECT id, content, source, created_at, updated_at FROM memories WHERE owner = ? ORDER BY created_at DESC LIMIT 200")
    .bind(owner)
    .all<MemoryRow>();
  return (results ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    source: row.source,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }));
}

export async function addMemory(db: D1Database, owner: string, content: string, source: string): Promise<MemoryItem | null> {
  const existing = await db
    .prepare("SELECT id FROM memories WHERE owner = ? AND content = ? LIMIT 1")
    .bind(owner, content)
    .first<{ id: string }>();
  if (existing) return null;

  const countRow = await db
    .prepare("SELECT COUNT(*) AS n FROM memories WHERE owner = ?")
    .bind(owner)
    .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) >= 200) return null;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO memories (id, owner, content, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, owner, content, source, now, now)
    .run();

  return {
    id,
    content,
    source,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateMemory(db: D1Database, owner: string, id: string, content: string): Promise<boolean> {
  const now = new Date().toISOString();
  const res = await db
    .prepare("UPDATE memories SET content = ?, updated_at = ? WHERE id = ? AND owner = ?")
    .bind(content, now, id, owner)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteMemory(db: D1Database, owner: string, id: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM memories WHERE id = ? AND owner = ?")
    .bind(id, owner)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function listMessages(db: D1Database, owner: string, limit = 40): Promise<ChatMessage[]> {
  const { results } = await db
    .prepare(
      `SELECT id, role, content, speech_ja, emotion, created_at FROM (
         SELECT id, role, content, speech_ja, emotion, created_at FROM messages
         WHERE owner = ? ORDER BY created_at DESC LIMIT ?
       ) recent ORDER BY created_at ASC`,
    )
    .bind(owner, limit)
    .all<MessageRow>();
  return (results ?? []).map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    speechJa: row.speech_ja,
    emotion: (row.emotion as Emotion | null) ?? null,
    createdAt: iso(row.created_at),
  }));
}

export async function addMessage(
  db: D1Database,
  owner: string,
  role: "user" | "assistant",
  content: string,
  emotion?: Emotion | null,
  speechJa?: string | null,
): Promise<ChatMessage> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO messages (id, owner, role, content, emotion, speech_ja, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, owner, role, content, emotion ?? null, speechJa ?? null, now)
    .run();

  const countRow = await db
    .prepare("SELECT COUNT(*) AS n FROM messages WHERE owner = ?")
    .bind(owner)
    .first<{ n: number }>();
  if (Number(countRow?.n ?? 0) > 400) {
    await db
      .prepare(
        `DELETE FROM messages WHERE owner = ? AND id IN (
           SELECT id FROM messages WHERE owner = ? ORDER BY created_at ASC LIMIT 80
         )`,
      )
      .bind(owner, owner)
      .run();
  }

  return {
    id,
    role,
    content,
    speechJa: speechJa ?? null,
    emotion: emotion ?? null,
    createdAt: now,
  };
}

export async function clearMessages(db: D1Database, owner: string): Promise<void> {
  await db.prepare("DELETE FROM messages WHERE owner = ?").bind(owner).run();
}
