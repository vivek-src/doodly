/**
 * Redis key plan for Doodly.
 *
 * Every per-room key and the room's Pub/Sub channel include the same
 * `{CODE}` hash tag, so they map to one slot on Redis Cluster and are easy to
 * inspect together with `SCAN MATCH room:{CODE}:*`.
 *
 *   room:{CODE}:meta        HASH    room metadata (host, phase, round, drawer, deadline, ...)
 *   room:{CODE}:players     HASH    playerId -> player details JSON
 *   room:{CODE}:scores      ZSET    playerId -> live score
 *   room:{CODE}:strokes     LIST    JSON-encoded current-round strokes
 *   room:{CODE}:used-words  SET     words already used in the match
 *   room:{CODE}:owner       STRING  short-lived timer-ownership lock (SET NX PX)
 *   room:events:{CODE}      PUB/SUB broadcast channel for the room
 *
 * Global index:
 *   rooms:open              ZSET    public room code -> connected player count
 */
export const ROOM_CODE_MIN_LENGTH = 4;
export const ROOM_CODE_MAX_LENGTH = 6;

/** Sorted set of open public rooms, scored by current connected player count. */
export const ROOM_OPEN_INDEX_KEY = "rooms:open";

/** Default TTL for the per-room timer ownership lock. */
export const ROOM_OWNER_LOCK_TTL_MS = 10_000;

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
  /** String: short-lived timer ownership lock. */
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

export function roomKeys(code: string): RoomKeys {
  const normalized = normalizeRoomCode(code);
  const tag = `{${normalized}}`;

  return {
    meta: `room:${tag}:meta`,
    players: `room:${tag}:players`,
    scores: `room:${tag}:scores`,
    strokes: `room:${tag}:strokes`,
    usedWords: `room:${tag}:used-words`,
    owner: `room:${tag}:owner`,
    channel: `room:events:${tag}`,
  };
}
