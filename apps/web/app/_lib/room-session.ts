export type RoomIntent = "play" | "create" | "join";

const PLAYER_ID_KEY = "doodly:playerId";
const PLAYER_NAME_KEY = "doodly:username";
const ROOM_CODE_KEY = "doodly:room";
const ROOM_INTENT_KEY = "doodly:intent";

function getSessionStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.sessionStorage;
  } catch {
    // Storage can be blocked in private browsing; the in-memory flow still works.
    return null;
  }
}

function writeValue(key: string, value: string): void {
  try {
    getSessionStorage()?.setItem(key, value);
  } catch {
    // Ignore storage failures and rely on the current route state.
  }
}

function readValue(key: string): string | null {
  try {
    return getSessionStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function savePlayerId(playerId: string): void {
  writeValue(PLAYER_ID_KEY, playerId);
}

export function readPlayerId(): string | null {
  return readValue(PLAYER_ID_KEY);
}

export function savePlayerName(name: string): void {
  writeValue(PLAYER_NAME_KEY, name);
}

export function readPlayerName(): string | null {
  return readValue(PLAYER_NAME_KEY);
}

export function saveRoomCode(code: string): void {
  writeValue(ROOM_CODE_KEY, code);
}

export function saveRoomIntent(intent: RoomIntent): void {
  writeValue(ROOM_INTENT_KEY, intent);
}

export function readRoomIntent(): RoomIntent | null {
  const value = readValue(ROOM_INTENT_KEY);

  return value === "play" || value === "create" || value === "join"
    ? value
    : null;
}
