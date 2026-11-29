/**
 * Redis key plan and numeric limits for Doodly.
 *
 * Every per-room key and the room's Pub/Sub channel include the same
 * `{CODE}` hash tag, so they map to one slot on Redis Cluster and allow
 * multi-key commands / Lua scripts on a room without cross-slot errors.
 * Inspect a room with `SCAN MATCH room:{CODE}:*`.
 *
 *   room:{CODE}:meta       HASH    host id, visibility, phase, round, drawer id,
 *                                  secret word, endsAt, max players
 *   room:{CODE}:players    HASH    playerId -> JSON (name, connected,
 *                                  disconnectedAt, hasGuessed)
 *   room:{CODE}:scores     ZSET    playerId -> live points
 *   room:{CODE}:strokes    LIST    drawing strokes for mid-round replay
 *   room:{CODE}:usedWords  SET     words already used in this match
 *   room:{CODE}:chat       LIST    recent chat/guess entries for reconnect snapshots
 *   room:{CODE}:owner      STRING  pod lease id (SET NX PX), renewed while active
 *   room:events:{CODE}     PUB/SUB broadcast channel for the room
 *
 * Global index:
 *   rooms:open             ZSET    public room code -> connected player count
 */
export const ROOM_CODE_MIN_LENGTH = 4;
export const ROOM_CODE_MAX_LENGTH = 6;

/** Maximum players allowed in one room. */
export const MAX_PLAYERS_PER_ROOM = 12;

/** Idle room expiry: ~30 minutes. */
export const ROOM_IDLE_TTL_SEC = 30 * 60;

/** Faster expiry once the last player leaves: ~60 seconds. */
export const ROOM_EMPTY_TTL_SEC = 60;

/** Short-lived per-room timer lease: ~10 seconds, renewed while active. */
export const TIMER_LEASE_MS = 10_000;

/** Cap on stored strokes per room for reconnect replay; cleared each round. */
export const MAX_STROKE_BUFFER = 1_000;

/** Sorted set of open public rooms, scored by current connected player count. */
export const ROOM_OPEN_INDEX_KEY = "rooms:open";

const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,6}$/;

export type RoomKeys = {
  /** Hash: room metadata. */
  meta: string;
  /** Hash: player details keyed by player id. */
  players: string;
  /** Sorted set: player id -> live points. */
  scores: string;
  /** List: current canvas strokes. */
  strokes: string;
  /** Set: words already used in this room. */
  usedWords: string;
  /** List: recent chat/guess entries for reconnect snapshots. */
  chat: string;
  /** String: short-lived timer ownership lease. */
  owner: string;
  /** Pub/Sub channel: room broadcasts. */
  channel: string;
};

export function normalizeRoomCode(code: string): string {
  const normalized = code.trim().toUpperCase();

  if (!ROOM_CODE_PATTERN.test(normalized)) {
    throw new Error(
      "Room code must be 4 to 6 uppercase letters or numbers.",
    );
  }

  return normalized;
}

function roomHashTag(code: string): string {
  return `{${normalizeRoomCode(code)}}`;
}

export function roomMetaKey(code: string): string {
  return `room:${roomHashTag(code)}:meta`;
}

export function roomPlayersKey(code: string): string {
  return `room:${roomHashTag(code)}:players`;
}

export function roomScoresKey(code: string): string {
  return `room:${roomHashTag(code)}:scores`;
}

export function roomStrokesKey(code: string): string {
  return `room:${roomHashTag(code)}:strokes`;
}

export function roomUsedWordsKey(code: string): string {
  return `room:${roomHashTag(code)}:usedWords`;
}

export function roomChatKey(code: string): string {
  return `room:${roomHashTag(code)}:chat`;
}

export function roomOwnerKey(code: string): string {
  return `room:${roomHashTag(code)}:owner`;
}

export function roomEventsChannel(code: string): string {
  return `room:events:${roomHashTag(code)}`;
}

export function roomKeys(code: string): RoomKeys {
  const tag = roomHashTag(code);

  return {
    meta: `room:${tag}:meta`,
    players: `room:${tag}:players`,
    scores: `room:${tag}:scores`,
    strokes: `room:${tag}:strokes`,
    usedWords: `room:${tag}:usedWords`,
    chat: `room:${tag}:chat`,
    owner: `room:${tag}:owner`,
    channel: `room:events:${tag}`,
  };
}
