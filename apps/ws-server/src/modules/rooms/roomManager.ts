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

export type QuickJoinResult = {
  roomCode: RoomCode;
  player: StoredPlayer;
  created: boolean;
  isHost: boolean;
};

/** Short codes excluding confusing characters: 0/O and 1/I. */
const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_CODE_LENGTH = 4;
const MAX_QUICK_JOIN_CANDIDATES = 5;
const MAX_ROOM_CODE_ATTEMPTS = 10;
const DEFAULT_TOTAL_ROUNDS = 3;

/**
 * Atomically join a public room if it still exists, is not finished, and has
 * space. Updates the rooms:open score to the new player count or removes the
 * room from the index when it becomes full.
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

redis.call("HSET", playersKey, playerId, playerJson)
redis.call("ZADD", scoresKey, "NX", 0, playerId)

local newCount = redis.call("HLEN", playersKey)

if newCount >= maxPlayers then
  redis.call("ZREM", openKey, roomCode)
else
  redis.call("ZADD", openKey, newCount, roomCode)
end

if idleTtlSec and idleTtlSec > 0 then
  redis.call("EXPIRE", metaKey, idleTtlSec)
  redis.call("EXPIRE", playersKey, idleTtlSec)
  redis.call("EXPIRE", scoresKey, idleTtlSec)
end

return "OK"
`;

/**
 * Atomically create a public room only if the generated code is unused.
 * Seats the creator as host and inserts the room into rooms:open with score 1.
 *
 * KEYS: meta, players, scores, rooms:open
 * ARGV: roomCode, playerId, playerJson, idleTtlSec, metaField, metaValue, ...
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

if redis.call("EXISTS", metaKey) == 1
  or redis.call("EXISTS", playersKey) == 1
  or redis.call("EXISTS", scoresKey) == 1 then
  return 0
end

local index = 5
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
redis.call("ZADD", openKey, 1, roomCode)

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

/** Generate a short uppercase room code without 0/O/1/I. */
export function generateRoomCode(): RoomCode {
  let code = "";

  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }

  return code as RoomCode;
}

async function createPublicRoom(
  playerId: PlayerId,
  name: string,
): Promise<QuickJoinResult> {
  const redis = getRedis();
  const player = createPlayer(playerId, name, true);
  const playerJson = JSON.stringify(player);
  const now = Date.now();
  const metaEntries: [string, string][] = [
    ["hostId", playerId],
    ["visibility", "public"],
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
      ...metaArgs,
    );

    if (Number(result) === 1) {
      return {
        roomCode,
        player,
        created: true,
        isHost: true,
      };
    }
  }

  throw new Error("Unable to allocate a unique room code.");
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

    if (result === "OK") {
      return {
        roomCode,
        player,
        created: false,
        isHost: false,
      };
    }
  }

  return createPublicRoom(playerId, name);
}
