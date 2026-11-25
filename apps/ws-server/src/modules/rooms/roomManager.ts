import { randomInt } from "node:crypto";
import type { PlayerId, RoomCode } from "@doodly/shared";
import {
  getRedis,
  MAX_PLAYERS_PER_ROOM,
  normalizeRoomCode,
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

/** Short codes excluding confusing characters: 0/O and 1/I. */
const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_CODE_LENGTH = 4;
const MAX_QUICK_JOIN_CANDIDATES = 5;
const MAX_ROOM_CODE_ATTEMPTS = 10;
const DEFAULT_TOTAL_ROUNDS = 3;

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
 * KEYS: meta, players, scores, rooms:open
 * ARGV: roomCode, playerId, playerJson, idleTtlSec, fallbackMaxPlayers
 */
const JOIN_ROOM_LUA = `
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local openKey = KEYS[4]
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

if idleTtlSec and idleTtlSec > 0 then
  redis.call("EXPIRE", metaKey, idleTtlSec)
  redis.call("EXPIRE", playersKey, idleTtlSec)
  redis.call("EXPIRE", scoresKey, idleTtlSec)
end

return { "OK", visibility }
`;

/**
 * Atomically create a room only if the generated code is unused. Seats the
 * creator as host; public rooms are inserted into rooms:open, private rooms
 * are explicitly kept out of it.
 *
 * KEYS: meta, players, scores, rooms:open
 * ARGV: roomCode, playerId, playerJson, idleTtlSec, addToOpenIndex,
 *       metaField, metaValue, ...
 */
const CREATE_ROOM_LUA = `
local metaKey = KEYS[1]
local playersKey = KEYS[2]
local scoresKey = KEYS[3]
local openKey = KEYS[4]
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

if idleTtlSec and idleTtlSec > 0 then
  redis.call("EXPIRE", metaKey, idleTtlSec)
  redis.call("EXPIRE", playersKey, idleTtlSec)
  redis.call("EXPIRE", scoresKey, idleTtlSec)
end

return 1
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
    const keys = roomKeys(roomCode);
    const result = await redis.eval(
      CREATE_ROOM_LUA,
      4,
      keys.meta,
      keys.players,
      keys.scores,
      ROOM_OPEN_INDEX_KEY,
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

    const keys = roomKeys(roomCode);
    const result = await redis.eval(
      JOIN_ROOM_LUA,
      4,
      keys.meta,
      keys.players,
      keys.scores,
      ROOM_OPEN_INDEX_KEY,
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
  const keys = roomKeys(roomCode);
  const result = await redis.eval(
    JOIN_ROOM_LUA,
    4,
    keys.meta,
    keys.players,
    keys.scores,
    ROOM_OPEN_INDEX_KEY,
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
