import { randomInt } from "node:crypto";
import type { PlayerId, RoomCode } from "@doodly/shared";
import {
  getRedis,
  MAX_PLAYERS_PER_ROOM,
  normalizeRoomCode,
  ROOM_EMPTY_TTL_SEC,
  ROOM_IDLE_TTL_SEC,
  ROOM_OPEN_INDEX_KEY,
  roomKeys,
} from "@doodly/redis";

export type RoomVisibility = "public" | "private";

export type StoredPlayer = {
  id: PlayerId;
  name: string;
  isHost: boolean;
  isConnected: boolean;
  disconnectedAt: number | null;
  hasGuessed: boolean;
};

export type QuickJoinInput = {
  playerId: PlayerId;
  name: string;
  /** Maximum open-room candidates to try before creating a new room. */
  maxCandidates?: number;
};

export type CreateRoomInput = {
  playerId: PlayerId;
  name: string;
  /** Defaults to public. Private rooms are excluded from rooms:open. */
  visibility?: RoomVisibility;
};

export type JoinRoomByCodeInput = {
  roomCode: string;
  playerId: PlayerId;
  name: string;
};

export type RoomAdmissionResult = {
  roomCode: RoomCode;
  player: StoredPlayer;
  visibility: RoomVisibility;
  created: boolean;
  isHost: boolean;
};

export type QuickJoinResult = RoomAdmissionResult;
export type CreateRoomResult = RoomAdmissionResult;

export type JoinRoomFailureCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "WRONG_PHASE";

export type JoinRoomByCodeResult =
  | ({ ok: true } & RoomAdmissionResult)
  | { ok: false; code: JoinRoomFailureCode };

export type LeaveRoomInput = {
  roomCode: string;
  playerId: PlayerId;
};

export type LeaveRoomResult =
  | {
      ok: true;
      roomEmpty: boolean;
      remainingConnected: number;
      removed: boolean;
    }
  | { ok: false; code: "ROOM_NOT_FOUND" };

export type MarkPlayerDisconnectedInput = {
  roomCode: string;
  playerId: PlayerId;
  /** Epoch milliseconds; defaults to Date.now(). */
  disconnectedAt?: number;
};

export type MarkPlayerDisconnectedResult =
  | { ok: true; roomEmpty: boolean; remainingConnected: number }
  | { ok: false; code: "ROOM_NOT_FOUND" | "PLAYER_NOT_FOUND" };

export type RemoveDisconnectedPlayerInput = {
  roomCode: string;
  playerId: PlayerId;
};

export type RemoveDisconnectedPlayerResult =
  | {
      ok: true;
      roomEmpty: boolean;
      remainingConnected: number;
      removed: boolean;
    }
  | {
      ok: false;
      code: "ROOM_NOT_FOUND" | "PLAYER_NOT_FOUND" | "PLAYER_RECONNECTED";
    };

export type CleanupEmptyRoomResult =
  | { ok: true; roomEmpty: boolean; remainingConnected: number }
  | { ok: false; code: "ROOM_NOT_FOUND" };

/** Short codes excluding confusing characters: 0/O and 1/I. */
const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_CODE_LENGTH = 4;
const MAX_QUICK_JOIN_CANDIDATES = 5;
const MAX_ROOM_CODE_ATTEMPTS = 10;
const DEFAULT_TOTAL_ROUNDS = 3;

/**
 * Shared Lua helpers.
 *
 * KEYS[1..6] are the room keys (meta, players, scores, strokes, usedWords,
 * owner) and KEYS[7] is the global rooms:open index.
 */
const LUA_HELPERS = `
local function countConnectedPlayers(playersKey)
  local connected = 0
  local entries = redis.call("HGETALL", playersKey)
  for i = 1, #entries, 2 do
    local ok, player = pcall(cjson.decode, entries[i + 1])
    if ok and player.isConnected ~= false then
      connected = connected + 1
    end
  end
  return connected
end

local function applyTtl(keys, ttlSec)
  if ttlSec and ttlSec > 0 then
    for i = 1, #keys do
      if redis.call("EXISTS", keys[i]) == 1 then
        redis.call("EXPIRE", keys[i], ttlSec)
      end
    end
  end
end

local function cleanupEmptyRoom(metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey, openKey, roomCode, emptyTtlSec)
  redis.call("ZREM", openKey, roomCode)
  applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, emptyTtlSec)
end
`;

function roomKeyArgs(roomCode: RoomCode): string[] {
  const keys = roomKeys(roomCode);
  return [
    keys.meta,
    keys.players,
    keys.scores,
    keys.strokes,
    keys.usedWords,
    keys.owner,
    ROOM_OPEN_INDEX_KEY,
  ];
}

type JoinScriptSuccess = { ok: true; visibility: RoomVisibility };
type JoinScriptFailure = {
  ok: false;
  reason: "NOT_FOUND" | "FINISHED" | "FULL";
};
type ParsedJoinScriptResult = JoinScriptSuccess | JoinScriptFailure;

/**
 * Atomically join a room if it still exists, is not finished, and has space.
 * Public rooms update their rooms:open score (or leave when full); private
 * rooms are always kept out of rooms:open.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, playerId, playerJson, idleTtlSec, fallbackMaxPlayers
 */
const JOIN_ROOM_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local playerId = ARGV[2]
local playerJson = ARGV[3]
local idleTtlSec = tonumber(ARGV[4])
local fallbackMaxPlayers = tonumber(ARGV[5]) or 12

if redis.call("EXISTS", metaKey) == 0 then
  redis.call("ZREM", openKey, roomCode)
  return "NOT_FOUND"
end

if redis.call("HGET", metaKey, "phase") == "game_over" then
  redis.call("ZREM", openKey, roomCode)
  return "FINISHED"
end

local maxPlayers = tonumber(redis.call("HGET", metaKey, "maxPlayers")) or fallbackMaxPlayers
local playerCount = redis.call("HLEN", playersKey)

if playerCount >= maxPlayers then
  redis.call("ZREM", openKey, roomCode)
  return "FULL"
end

local visibility = redis.call("HGET", metaKey, "visibility") or "public"

redis.call("HSET", playersKey, playerId, playerJson)
redis.call("ZADD", scoresKey, "NX", 0, playerId)

local newCount = redis.call("HLEN", playersKey)

if newCount >= maxPlayers or visibility ~= "public" then
  redis.call("ZREM", openKey, roomCode)
else
  redis.call("ZADD", openKey, newCount, roomCode)
end

applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, idleTtlSec)

return { "OK", visibility }
`;

/**
 * Atomically create a room only if the generated code is unused. Seats the
 * creator as host; public rooms are inserted into rooms:open, private rooms
 * are explicitly kept out of it.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, playerId, playerJson, idleTtlSec, addToOpenIndex,
 *       metaField, metaValue, ...
 */
const CREATE_ROOM_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local playerId = ARGV[2]
local playerJson = ARGV[3]
local idleTtlSec = tonumber(ARGV[4])
local addToOpenIndex = ARGV[5] == "1"

if redis.call("EXISTS", metaKey) == 1
  or redis.call("EXISTS", playersKey) == 1
  or redis.call("EXISTS", scoresKey) == 1 then
  return 0
end

local index = 6
while index <= #ARGV do
  local field = ARGV[index]
  local value = ARGV[index + 1]
  if value == nil then
    break
  end
  redis.call("HSET", metaKey, field, value)
  index = index + 2
end

redis.call("HSET", playersKey, playerId, playerJson)
redis.call("ZADD", scoresKey, "NX", 0, playerId)

if addToOpenIndex then
  redis.call("ZADD", openKey, 1, roomCode)
else
  redis.call("ZREM", openKey, roomCode)
end

applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, idleTtlSec)

return 1
`;

/**
 * Atomically remove a player from a room. If no connected players remain,
 * remove the room from rooms:open and give every room key the short
 * empty-room TTL so Redis cleans it up naturally.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, playerId, idleTtlSec, emptyTtlSec
 */
const LEAVE_ROOM_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local playerId = ARGV[2]
local idleTtlSec = tonumber(ARGV[3])
local emptyTtlSec = tonumber(ARGV[4])

if redis.call("EXISTS", metaKey) == 0 then
  redis.call("ZREM", openKey, roomCode)
  return "NOT_FOUND"
end

local removed = redis.call("HDEL", playersKey, playerId)
redis.call("ZREM", scoresKey, playerId)

local remaining = countConnectedPlayers(playersKey)

if remaining == 0 then
  cleanupEmptyRoom(metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey, openKey, roomCode, emptyTtlSec)
  return { "OK", "EMPTY", 0, removed }
end

local visibility = redis.call("HGET", metaKey, "visibility") or "public"

if visibility == "public" then
  local maxPlayers = tonumber(redis.call("HGET", metaKey, "maxPlayers")) or 12
  if remaining >= maxPlayers then
    redis.call("ZREM", openKey, roomCode)
  else
    redis.call("ZADD", openKey, remaining, roomCode)
  end
else
  redis.call("ZREM", openKey, roomCode)
end

applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, idleTtlSec)

return { "OK", "ACTIVE", remaining, removed }
`;

/**
 * Mark a player as disconnected. If that was the last connected player,
 * remove the room from rooms:open and set the short empty-room TTL.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, playerId, disconnectedAt, idleTtlSec, emptyTtlSec
 */
const MARK_DISCONNECTED_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local playerId = ARGV[2]
local disconnectedAt = tonumber(ARGV[3])
local idleTtlSec = tonumber(ARGV[4])
local emptyTtlSec = tonumber(ARGV[5])

if redis.call("EXISTS", metaKey) == 0 then
  redis.call("ZREM", openKey, roomCode)
  return "NOT_FOUND"
end

local rawPlayer = redis.call("HGET", playersKey, playerId)

if not rawPlayer then
  return "PLAYER_NOT_FOUND"
end

local decoded, player = pcall(cjson.decode, rawPlayer)

if not decoded or type(player) ~= "table" then
  return "PLAYER_NOT_FOUND"
end

player.isConnected = false
player.disconnectedAt = disconnectedAt
redis.call("HSET", playersKey, playerId, cjson.encode(player))

local remaining = countConnectedPlayers(playersKey)

if remaining == 0 then
  cleanupEmptyRoom(metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey, openKey, roomCode, emptyTtlSec)
  return { "OK", "EMPTY", 0 }
end

local visibility = redis.call("HGET", metaKey, "visibility") or "public"

if visibility == "public" then
  local maxPlayers = tonumber(redis.call("HGET", metaKey, "maxPlayers")) or 12
  if remaining >= maxPlayers then
    redis.call("ZREM", openKey, roomCode)
  else
    redis.call("ZADD", openKey, remaining, roomCode)
  end
else
  redis.call("ZREM", openKey, roomCode)
end

applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, idleTtlSec)

return { "OK", "ACTIVE", remaining }
`;

/**
 * Grace-expiry hook for a single disconnected player: remove their seat only
 * if they are still disconnected. If they reconnected in the meantime, keep
 * the player record untouched.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, playerId, idleTtlSec, emptyTtlSec
 */
const REMOVE_DISCONNECTED_PLAYER_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local playerId = ARGV[2]
local idleTtlSec = tonumber(ARGV[3])
local emptyTtlSec = tonumber(ARGV[4])

if redis.call("EXISTS", metaKey) == 0 then
  redis.call("ZREM", openKey, roomCode)
  return "NOT_FOUND"
end

local rawPlayer = redis.call("HGET", playersKey, playerId)

if not rawPlayer then
  return "PLAYER_NOT_FOUND"
end

local decoded, player = pcall(cjson.decode, rawPlayer)

if decoded and type(player) == "table" and player.isConnected ~= false then
  return "PLAYER_RECONNECTED"
end

local removed = redis.call("HDEL", playersKey, playerId)
redis.call("ZREM", scoresKey, playerId)

local remaining = countConnectedPlayers(playersKey)

if remaining == 0 then
  cleanupEmptyRoom(metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey, openKey, roomCode, emptyTtlSec)
  return { "OK", "EMPTY", 0, removed }
end

local visibility = redis.call("HGET", metaKey, "visibility") or "public"

if visibility == "public" then
  local maxPlayers = tonumber(redis.call("HGET", metaKey, "maxPlayers")) or 12
  if remaining >= maxPlayers then
    redis.call("ZREM", openKey, roomCode)
  else
    redis.call("ZADD", openKey, remaining, roomCode)
  end
else
  redis.call("ZREM", openKey, roomCode)
end

applyTtl({ metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey }, idleTtlSec)

return { "OK", "ACTIVE", remaining, removed }
`;

/**
 * Grace-expiry hook: clean a room only if it currently has no connected
 * players. If someone reconnected in the meantime, leave it active.
 *
 * KEYS: meta, players, scores, strokes, usedWords, owner, rooms:open
 * ARGV: roomCode, emptyTtlSec
 */
const CLEANUP_EMPTY_ROOM_LUA = `${LUA_HELPERS}
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local strokesKey = KEYS[4]
local usedWordsKey = KEYS[5]
local ownerKey = KEYS[6]
local openKey = KEYS[7]
local roomCode = ARGV[1]
local emptyTtlSec = tonumber(ARGV[2])

if redis.call("EXISTS", metaKey) == 0 then
  redis.call("ZREM", openKey, roomCode)
  return "NOT_FOUND"
end

local remaining = countConnectedPlayers(playersKey)

if remaining > 0 then
  local visibility = redis.call("HGET", metaKey, "visibility") or "public"

  if visibility == "public" then
    local maxPlayers = tonumber(redis.call("HGET", metaKey, "maxPlayers")) or 12
    if remaining >= maxPlayers then
      redis.call("ZREM", openKey, roomCode)
    else
      redis.call("ZADD", openKey, remaining, roomCode)
    end
  else
    redis.call("ZREM", openKey, roomCode)
  end

  return { "ACTIVE", remaining }
end

cleanupEmptyRoom(metaKey, playersKey, scoresKey, strokesKey, usedWordsKey, ownerKey, openKey, roomCode, emptyTtlSec)
return { "EMPTY", 0 }
`;

function createPlayer(
  playerId: PlayerId,
  name: string,
  isHost: boolean,
): StoredPlayer {
  return {
    id: playerId,
    name: name.trim(),
    isHost,
    isConnected: true,
    disconnectedAt: null,
    hasGuessed: false,
  };
}

function parseRoomCode(raw: string): RoomCode | null {
  try {
    return normalizeRoomCode(raw) as RoomCode;
  } catch {
    return null;
  }
}

function parseJoinScriptResult(
  result: unknown,
): ParsedJoinScriptResult | null {
  if (Array.isArray(result) && result[0] === "OK") {
    return {
      ok: true,
      visibility: result[1] === "private" ? "private" : "public",
    };
  }

  if (result === "NOT_FOUND" || result === "FINISHED" || result === "FULL") {
    return { ok: false, reason: result };
  }

  return null;
}

function joinFailureCode(reason: JoinScriptFailure["reason"]): JoinRoomFailureCode {
  switch (reason) {
    case "FULL":
      return "ROOM_FULL";
    case "FINISHED":
      return "WRONG_PHASE";
    case "NOT_FOUND":
      return "ROOM_NOT_FOUND";
  }
}

function parseLeaveScriptResult(result: unknown): LeaveRoomResult | null {
  if (Array.isArray(result) && result[0] === "OK") {
    return {
      ok: true,
      roomEmpty: result[1] === "EMPTY",
      remainingConnected: Number(result[2] ?? 0),
      removed: Number(result[3] ?? 0) > 0,
    };
  }

  if (result === "NOT_FOUND") {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  return null;
}

function parseDisconnectScriptResult(
  result: unknown,
): MarkPlayerDisconnectedResult | null {
  if (Array.isArray(result) && result[0] === "OK") {
    return {
      ok: true,
      roomEmpty: result[1] === "EMPTY",
      remainingConnected: Number(result[2] ?? 0),
    };
  }

  if (result === "NOT_FOUND") {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  if (result === "PLAYER_NOT_FOUND") {
    return { ok: false, code: "PLAYER_NOT_FOUND" };
  }

  return null;
}

function parseCleanupScriptResult(
  result: unknown,
): CleanupEmptyRoomResult | null {
  if (Array.isArray(result) && result[0] === "EMPTY") {
    return { ok: true, roomEmpty: true, remainingConnected: 0 };
  }

  if (Array.isArray(result) && result[0] === "ACTIVE") {
    return {
      ok: true,
      roomEmpty: false,
      remainingConnected: Number(result[1] ?? 0),
    };
  }

  if (result === "NOT_FOUND") {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  return null;
}

/** Generate a short uppercase room code without 0/O/1/I. */
export function generateRoomCode(): RoomCode {
  let code = "";

  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }

  return code as RoomCode;
}

async function createRoomWithVisibility(
  playerId: PlayerId,
  name: string,
  visibility: RoomVisibility,
): Promise<CreateRoomResult> {
  const redis = getRedis();
  const player = createPlayer(playerId, name, true);
  const playerJson = JSON.stringify(player);
  const now = Date.now();
  const metaEntries: [string, string][] = [
    ["hostId", playerId],
    ["visibility", visibility],
    ["phase", "lobby"],
    ["round", "0"],
    ["totalRounds", String(DEFAULT_TOTAL_ROUNDS)],
    ["drawerId", ""],
    ["secretWord", ""],
    ["endsAt", ""],
    ["maxPlayers", String(MAX_PLAYERS_PER_ROOM)],
    ["createdAt", String(now)],
  ];
  const metaArgs = metaEntries.flatMap(([field, value]) => [field, value]);
  const addToOpenIndex = visibility === "public" ? "1" : "0";

  for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
    const roomCode = generateRoomCode();
    const result = await redis.eval(
      CREATE_ROOM_LUA,
      7,
      ...roomKeyArgs(roomCode),
      roomCode,
      playerId,
      playerJson,
      String(ROOM_IDLE_TTL_SEC),
      addToOpenIndex,
      ...metaArgs,
    );

    if (Number(result) === 1) {
      return {
        roomCode,
        player,
        visibility,
        created: true,
        isHost: true,
      };
    }
  }

  throw new Error("Unable to allocate a unique room code.");
}

/** Create a public or private room with the creator seated as host. */
export async function createRoom(
  input: CreateRoomInput,
): Promise<CreateRoomResult> {
  return createRoomWithVisibility(
    input.playerId,
    input.name,
    input.visibility ?? "public",
  );
}

/**
 * Seat a player in an existing public room when possible, preferring fuller
 * rooms, or create a new public room with the player as host.
 */
export async function quickJoinRoom(
  input: QuickJoinInput,
): Promise<QuickJoinResult> {
  const { playerId, name } = input;
  const maxCandidates = Math.max(
    1,
    input.maxCandidates ?? MAX_QUICK_JOIN_CANDIDATES,
  );
  const redis = getRedis();
  const player = createPlayer(playerId, name, false);
  const playerJson = JSON.stringify(player);

  const candidates = await redis.zrevrange(
    ROOM_OPEN_INDEX_KEY,
    0,
    maxCandidates - 1,
  );

  for (const rawCode of candidates) {
    const roomCode = parseRoomCode(rawCode);

    if (!roomCode) {
      await redis.zrem(ROOM_OPEN_INDEX_KEY, rawCode);
      continue;
    }

    const result = await redis.eval(
      JOIN_ROOM_LUA,
      7,
      ...roomKeyArgs(roomCode),
      roomCode,
      playerId,
      playerJson,
      String(ROOM_IDLE_TTL_SEC),
      String(MAX_PLAYERS_PER_ROOM),
    );
    const parsed = parseJoinScriptResult(result);

    if (parsed?.ok) {
      return {
        roomCode,
        player,
        visibility: parsed.visibility,
        created: false,
        isHost: false,
      };
    }
  }

  return createRoomWithVisibility(playerId, name, "public");
}

/**
 * Join a specific room by code. Works for both public and private rooms;
 * private rooms are never required to be in rooms:open.
 */
export async function joinRoomByCode(
  input: JoinRoomByCodeInput,
): Promise<JoinRoomByCodeResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  const redis = getRedis();
  const player = createPlayer(input.playerId, input.name, false);
  const result = await redis.eval(
    JOIN_ROOM_LUA,
    7,
    ...roomKeyArgs(roomCode),
    roomCode,
    input.playerId,
    JSON.stringify(player),
    String(ROOM_IDLE_TTL_SEC),
    String(MAX_PLAYERS_PER_ROOM),
  );
  const parsed = parseJoinScriptResult(result);

  if (!parsed) {
    throw new Error("Unexpected join room result from Redis.");
  }

  if (!parsed.ok) {
    return { ok: false, code: joinFailureCode(parsed.reason) };
  }

  return {
    ok: true,
    roomCode,
    player,
    visibility: parsed.visibility,
    created: false,
    isHost: false,
  };
}

/**
 * Remove a player from a room. When the last connected player leaves, the room
 * is removed from rooms:open and all room keys receive the short empty-room
 * TTL so Redis reclaims them naturally.
 */
export async function leaveRoom(input: LeaveRoomInput): Promise<LeaveRoomResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  const redis = getRedis();
  const result = await redis.eval(
    LEAVE_ROOM_LUA,
    7,
    ...roomKeyArgs(roomCode),
    roomCode,
    input.playerId,
    String(ROOM_IDLE_TTL_SEC),
    String(ROOM_EMPTY_TTL_SEC),
  );
  const parsed = parseLeaveScriptResult(result);

  if (!parsed) {
    throw new Error("Unexpected leave room result from Redis.");
  }

  return parsed;
}

/**
 * Mark a player disconnected while keeping their seat for a possible
 * reconnect. If no connected players remain, apply empty-room cleanup.
 */
export async function markPlayerDisconnected(
  input: MarkPlayerDisconnectedInput,
): Promise<MarkPlayerDisconnectedResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  const redis = getRedis();
  const result = await redis.eval(
    MARK_DISCONNECTED_LUA,
    7,
    ...roomKeyArgs(roomCode),
    roomCode,
    input.playerId,
    String(input.disconnectedAt ?? Date.now()),
    String(ROOM_IDLE_TTL_SEC),
    String(ROOM_EMPTY_TTL_SEC),
  );
  const parsed = parseDisconnectScriptResult(result);

  if (!parsed) {
    throw new Error("Unexpected disconnect result from Redis.");
  }

  return parsed;
}

/**
 * Remove a player seat after the disconnect grace period, but only if the
 * player is still marked disconnected in Redis.
 */
export async function removeDisconnectedPlayer(
  input: RemoveDisconnectedPlayerInput,
): Promise<RemoveDisconnectedPlayerResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  const redis = getRedis();
  const result = await redis.eval(
    REMOVE_DISCONNECTED_PLAYER_LUA,
    7,
    ...roomKeyArgs(roomCode),
    roomCode,
    input.playerId,
    String(ROOM_IDLE_TTL_SEC),
    String(ROOM_EMPTY_TTL_SEC),
  );

  if (result === "NOT_FOUND") {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  if (result === "PLAYER_NOT_FOUND") {
    return { ok: false, code: "PLAYER_NOT_FOUND" };
  }

  if (result === "PLAYER_RECONNECTED") {
    return { ok: false, code: "PLAYER_RECONNECTED" };
  }

  const parsed = parseLeaveScriptResult(result);

  if (!parsed) {
    throw new Error("Unexpected remove disconnected player result from Redis.");
  }

  return parsed;
}

/**
 * Clean up an empty room after a disconnect grace period expires. If a player
 * reconnected in the meantime, the room stays active and indexed.
 */
export async function cleanupEmptyRoom(
  rawRoomCode: string,
): Promise<CleanupEmptyRoomResult> {
  const roomCode = parseRoomCode(rawRoomCode);

  if (!roomCode) {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  const redis = getRedis();
  const result = await redis.eval(
    CLEANUP_EMPTY_ROOM_LUA,
    7,
    ...roomKeyArgs(roomCode),
    roomCode,
    String(ROOM_EMPTY_TTL_SEC),
  );
  const parsed = parseCleanupScriptResult(result);

  if (!parsed) {
    throw new Error("Unexpected cleanup room result from Redis.");
  }

  return parsed;
}
