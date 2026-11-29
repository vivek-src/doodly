import { randomUUID } from "node:crypto";
import type { GamePhase, RoomCode } from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  roomMetaKey,
  roomOwnerKey,
  TIMER_LEASE_MS,
} from "@doodly/redis";
import { socketsByRoom } from "../../ws/registry.js";

export const DEFAULT_TIMER_COORDINATOR_INTERVAL_MS = 750;
export const DEFAULT_TIMER_LEASE_TTL_MS = TIMER_LEASE_MS;

const POD_ID =
  process.env.POD_NAME?.trim() ||
  process.env.HOSTNAME?.trim() ||
  randomUUID();

const GAME_PHASES: readonly GamePhase[] = [
  "lobby",
  "choosing",
  "drawing",
  "round_summary",
  "game_over",
];

export type RoomTimerState = {
  roomCode: RoomCode;
  phase: GamePhase | null;
  endsAt: number | null;
  nextHintAt: number | null;
  turnSeq: number;
};

export type RoomLeaseOptions = {
  podId?: string;
  leaseTtlMs?: number;
};

export type RoomTransitionFields = Record<string, string | number | null>;

export type TransitionRoomStateInput = {
  roomCode: string;
  expectedPhase: GamePhase;
  expectedTurnSeq: number;
  nextPhase: GamePhase;
  endsAt: number | null;
  nextHintAt: number | null;
  /** Extra meta fields to update atomically (round, drawerId, secretWord...). */
  fields?: RoomTransitionFields;
  /**
   * When provided, the transition only succeeds if this pod owns the room
   * lease. Omit for guess/action transitions that only need the stale guard.
   */
  ownerPodId?: string;
};

export type TransitionRoomStateResult =
  | { ok: true; turnSeq: number }
  | { ok: false; code: "ROOM_NOT_FOUND" | "NOT_OWNER" | "STALE" };

export type TimerDueKind = "phase" | "hint";

export type TimerCoordinatorRoomContext = {
  roomCode: RoomCode;
  podId: string;
  now: number;
  state: RoomTimerState;
  due: readonly TimerDueKind[];
};

export type TimerCoordinatorOptions = {
  /** How often the shared coordinator ticks. Defaults to 750ms. */
  intervalMs?: number;
  /** Room owner lease TTL. Defaults to TIMER_LEASE_MS (~10s). */
  leaseTtlMs?: number;
  podId?: string;
  /** Called only for rooms this pod owns whose deadline/hint is due. */
  onRoomDue?: (
    context: TimerCoordinatorRoomContext,
  ) => void | Promise<void>;
};

export type TimerCoordinatorTickOptions = TimerCoordinatorOptions & {
  /** Override clock for tests. */
  now?: number;
};

const RENEW_LEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[2]))
  return 1
end

return 0
`;

const RELEASE_LEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end

return 0
`;

/**
 * Atomically advance a room phase/deadlines only if the current phase and
 * turnSeq still match what the caller read. Increments turnSeq so a late
 * guess and the timer cannot both transition the same turn.
 *
 * KEYS: meta, owner
 * ARGV: podId, expectedPhase, expectedTurnSeq, nextPhase, endsAt,
 *       nextHintAt, checkOwner, extraField, extraValue, ...
 */
const TRANSITION_ROOM_LUA = `
local metaKey = KEYS[1]
local ownerKey = KEYS[2]
local podId = ARGV[1]
local expectedPhase = ARGV[2]
local expectedTurnSeq = tonumber(ARGV[3]) or 0
local nextPhase = ARGV[4]
local endsAt = ARGV[5]
local nextHintAt = ARGV[6]
local checkOwner = ARGV[7] == "1"

if redis.call("EXISTS", metaKey) == 0 then
  return "NOT_FOUND"
end

if checkOwner and redis.call("GET", ownerKey) ~= podId then
  return "NOT_OWNER"
end

local currentPhase = redis.call("HGET", metaKey, "phase") or ""
local currentTurnSeq = tonumber(redis.call("HGET", metaKey, "turnSeq")) or 0

if currentPhase ~= expectedPhase or currentTurnSeq ~= expectedTurnSeq then
  return "STALE"
end

redis.call(
  "HSET",
  metaKey,
  "phase", nextPhase,
  "endsAt", endsAt,
  "nextHintAt", nextHintAt
)

local index = 8

while index <= #ARGV do
  local field = ARGV[index]
  local value = ARGV[index + 1]

  if value == nil then
    break
  end

  redis.call("HSET", metaKey, field, value)
  index = index + 2
end

local newTurnSeq = redis.call("HINCRBY", metaKey, "turnSeq", 1)
return { "OK", tostring(newTurnSeq) }
`;

function logError(message: string, error: unknown): void {
  console.error(`[timer] ${message}`, error);
}

/** Pod identity used for owner leases unless explicitly overridden. */
export function getTimerPodId(): string {
  return POD_ID;
}

function resolvePodId(podId?: string): string {
  const resolved = podId?.trim();
  return resolved ? resolved : POD_ID;
}

function resolveLeaseTtlMs(leaseTtlMs?: number): number {
  const ttl = leaseTtlMs ?? DEFAULT_TIMER_LEASE_TTL_MS;

  if (!Number.isFinite(ttl) || ttl <= 0) {
    throw new Error("Lease TTL must be a positive number of milliseconds.");
  }

  return Math.trunc(ttl);
}

function parsePhase(raw: string | null): GamePhase | null {
  if (!raw) {
    return null;
  }

  return GAME_PHASES.includes(raw as GamePhase)
    ? (raw as GamePhase)
    : null;
}

function parseOptionalTimestamp(raw: string | null): number | null {
  if (raw === null || raw === "" || raw === "null") {
    return null;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

function parseTurnSeq(raw: string | null): number {
  if (raw === null || raw === "") {
    return 0;
  }

  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function encodeMetaValue(value: string | number | null): string {
  if (value === null) {
    return "";
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Timer metadata numbers must be finite.");
    }

    return String(Math.trunc(value));
  }

  return value;
}

/**
 * Acquire or renew `room:{CODE}:owner` for this pod.
 *
 * Uses SET NX PX for a fresh lease, then a Lua compare-and-PEXPIRE when the
 * key is already held so another pod's lease is never overwritten.
 */
export async function acquireOrRenewRoomLease(
  roomCode: string,
  options: RoomLeaseOptions = {},
): Promise<boolean> {
  const normalizedRoomCode = normalizeRoomCode(roomCode);
  const podId = resolvePodId(options.podId);
  const leaseTtlMs = resolveLeaseTtlMs(options.leaseTtlMs);
  const ownerKey = roomOwnerKey(normalizedRoomCode);
  const redis = getRedis();

  const acquired = await redis.set(
    ownerKey,
    podId,
    "PX",
    leaseTtlMs,
    "NX",
  );

  if (acquired === "OK") {
    return true;
  }

  const renewed = await redis.eval(
    RENEW_LEASE_LUA,
    1,
    ownerKey,
    podId,
    String(leaseTtlMs),
  );

  return Number(renewed) === 1;
}

/** Release the room lease only if this pod currently owns it. */
export async function releaseRoomLease(
  roomCode: string,
  options: RoomLeaseOptions = {},
): Promise<boolean> {
  const normalizedRoomCode = normalizeRoomCode(roomCode);
  const podId = resolvePodId(options.podId);
  const ownerKey = roomOwnerKey(normalizedRoomCode);
  const result = await getRedis().eval(
    RELEASE_LEASE_LUA,
    1,
    ownerKey,
    podId,
  );

  return Number(result) === 1;
}

/**
 * Read the authoritative timer fields from `room:{CODE}:meta`.
 * Returns null when the room metadata no longer exists.
 */
export async function readRoomTimerState(
  roomCode: string,
): Promise<RoomTimerState | null> {
  const normalizedRoomCode = normalizeRoomCode(roomCode) as RoomCode;
  const values = await getRedis().hmget(
    roomMetaKey(normalizedRoomCode),
    "phase",
    "endsAt",
    "nextHintAt",
    "turnSeq",
  );
  const [phaseRaw, endsAtRaw, nextHintAtRaw, turnSeqRaw] = values;

  if (
    phaseRaw === null &&
    endsAtRaw === null &&
    nextHintAtRaw === null &&
    turnSeqRaw === null
  ) {
    return null;
  }

  return {
    roomCode: normalizedRoomCode,
    phase: parsePhase(phaseRaw),
    endsAt: parseOptionalTimestamp(endsAtRaw),
    nextHintAt: parseOptionalTimestamp(nextHintAtRaw),
    turnSeq: parseTurnSeq(turnSeqRaw),
  };
}

/**
 * Atomically transition a room's phase/deadlines with a stale-transition
 * guard on both `phase` and monotonic `turnSeq`.
 */
export async function transitionRoomState(
  input: TransitionRoomStateInput,
): Promise<TransitionRoomStateResult> {
  const normalizedRoomCode = normalizeRoomCode(input.roomCode);

  if (
    !Number.isInteger(input.expectedTurnSeq) ||
    input.expectedTurnSeq < 0
  ) {
    throw new Error("expectedTurnSeq must be a non-negative integer.");
  }

  const checkOwner = input.ownerPodId !== undefined;
  const podId = checkOwner ? resolvePodId(input.ownerPodId) : "";
  const fieldArgs: string[] = [];

  for (const [field, value] of Object.entries(input.fields ?? {})) {
    fieldArgs.push(field, encodeMetaValue(value));
  }

  const result = await getRedis().eval(
    TRANSITION_ROOM_LUA,
    2,
    roomMetaKey(normalizedRoomCode),
    roomOwnerKey(normalizedRoomCode),
    podId,
    input.expectedPhase,
    String(input.expectedTurnSeq),
    input.nextPhase,
    encodeMetaValue(input.endsAt),
    encodeMetaValue(input.nextHintAt),
    checkOwner ? "1" : "0",
    ...fieldArgs,
  );

  if (Array.isArray(result) && result[0] === "OK") {
    return {
      ok: true,
      turnSeq: Number(result[1] ?? input.expectedTurnSeq + 1),
    };
  }

  if (result === "NOT_FOUND") {
    return { ok: false, code: "ROOM_NOT_FOUND" };
  }

  if (result === "NOT_OWNER") {
    return { ok: false, code: "NOT_OWNER" };
  }

  if (result === "STALE") {
    return { ok: false, code: "STALE" };
  }

  throw new Error("Unexpected room transition result from Redis.");
}

const roomsInFlight = new Set<RoomCode>();

/**
 * Run one coordinator pass over all rooms with local sockets.
 *
 * Renews/acquires each room's owner lease and invokes `onRoomDue` for rooms
 * this pod owns when `endsAt` or `nextHintAt` has passed.
 */
export async function runTimerCoordinatorTick(
  options: TimerCoordinatorTickOptions = {},
): Promise<void> {
  const now = options.now ?? Date.now();
  const podId = resolvePodId(options.podId);
  const leaseTtlMs = resolveLeaseTtlMs(options.leaseTtlMs);
  const roomCodes = [...socketsByRoom.keys()];

  await Promise.all(
    roomCodes.map(async (roomCode) => {
      if (roomsInFlight.has(roomCode)) {
        return;
      }

      roomsInFlight.add(roomCode);

      try {
        const owned = await acquireOrRenewRoomLease(roomCode, {
          podId,
          leaseTtlMs,
        });

        if (!owned || !options.onRoomDue) {
          return;
        }

        const state = await readRoomTimerState(roomCode);

        if (!state) {
          return;
        }

        const due: TimerDueKind[] = [];

        if (state.endsAt !== null && state.endsAt <= now) {
          due.push("phase");
        }

        if (state.nextHintAt !== null && state.nextHintAt <= now) {
          due.push("hint");
        }

        if (due.length === 0) {
          return;
        }

        await options.onRoomDue({
          roomCode,
          podId,
          now,
          state,
          due,
        });
      } catch (error) {
        logError(`Room ${roomCode} coordinator tick failed`, error);
      } finally {
        roomsInFlight.delete(roomCode);
      }
    }),
  );
}

let coordinatorTimer: ReturnType<typeof setInterval> | undefined;
let coordinatorUsers = 0;
let coordinatorOptions: TimerCoordinatorOptions | null = null;

/**
 * Start or join the single process-wide coordinator interval.
 *
 * The first caller's options configure the shared interval. Returns a stop
 * function; the interval stops when the last caller stops it.
 */
export function startTimerCoordinator(
  options: TimerCoordinatorOptions = {},
): () => void {
  const intervalMs =
    options.intervalMs ?? DEFAULT_TIMER_COORDINATOR_INTERVAL_MS;

  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }

  coordinatorUsers += 1;

  if (!coordinatorTimer) {
    coordinatorOptions = options;
    coordinatorTimer = setInterval(() => {
      if (!coordinatorOptions) {
        return;
      }

      void runTimerCoordinatorTick(coordinatorOptions).catch((error) => {
        logError("Coordinator tick failed", error);
      });
    }, intervalMs);
    coordinatorTimer.unref();
  }

  let stopped = false;

  return () => {
    if (stopped) {
      return;
    }

    stopped = true;
    coordinatorUsers -= 1;

    if (coordinatorUsers === 0 && coordinatorTimer) {
      clearInterval(coordinatorTimer);
      coordinatorTimer = undefined;
      coordinatorOptions = null;
    }
  };
}
