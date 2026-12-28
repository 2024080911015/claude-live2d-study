const PREFIX = "claude-companion";

let activePlayerId = "local:guest";

export function setActivePlayerId(playerId: string) {
  activePlayerId = playerId.trim() || "local:guest";
}

export function getActivePlayerId(): string {
  return activePlayerId;
}

export function playerKey(name: string, playerId = activePlayerId): string {
  return `${PREFIX}:${playerId}:${name}`;
}

export function readPlayerJson<T>(name: string, fallback: T, playerId = activePlayerId): T {
  try {
    const raw = localStorage.getItem(playerKey(name, playerId));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writePlayerJson(name: string, value: unknown, playerId = activePlayerId) {
  localStorage.setItem(playerKey(name, playerId), JSON.stringify(value));
}

export function localGuestId(): string {
  const key = `${PREFIX}:guest-id`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[a-z0-9:_-]{6,80}$/i.test(existing)) return existing;
    const id = `local:${crypto.randomUUID()}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return "local:guest";
  }
}
