import { randomInt } from "node:crypto";
import type { ErrorCode, GamePhase, PlayerId, RoomCode } from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  roomMetaKey,
  roomPlayersKey,
} from "@doodly/redis";
import {
  transitionRoomState,
  type TimerCoordinatorRoomContext,
} from "./timerLease";

/** Minimum connected players required before a match can start. */
export const MIN_PLAYERS_TO_START = 2;

/** Public lobby countdown before auto-starting a match (~7s). */
export const DEFAULT_LOBBY_COUNTDOWN_MS = 7_000;

const GAME_PHASES: readonly GamePhase[] = [
  "lobby",
  "choosing",
  "drawing",
  "round_summary",
  "game_over",
];

export type RoomVisibility = "public" | "private";

export type RoomGameState = {
  roomCode: RoomCode;
  phase: GamePhase | null;
  visibility: RoomVisibility;
  hostId: PlayerId | null;
  endsAt: number | null;
  nextHintAt: number | null;
  turnSeq: number;
  round: number;
  totalRounds: number;
  drawerId: PlayerId | null;
  secretWord: string;
  connectedPlayerIds: PlayerId[];
};

export type GameEngineErrorCode = Extract<
  ErrorCode,
  "ROOM_NOT_FOUND" | "NOT_HOST" | "WRONG_PHASE"
>;

export type GameEngineFailure = {
  ok: false;
  code: GameEngineErrorCode;
  message: string;
};

export type GameEngineAction =
  | "noop"
  | "waiting_for_players"
  | "waiting_for_host"
  | "countdown_started"
  | "countdown_active"
  | "countdown_cancelled"
  | "started";

export type GameEngineResult =
  | {
      ok: true;
      action: GameEngineAction;
      roomCode: RoomCode;
      endsAt: number | null;
      turnSeq?: number;
      round?: number;
      drawerId?: PlayerId | null;
    }
  | GameEngineFailure;

export type SyncLobbyInput = {
  roomCode: string;
  now?: number;
  /** Override the public lobby countdown duration. */
  countdownMs?: number;
  /** Lease owner when invoked by the timer coordinator. */
  ownerPodId?: string;
};

export type LobbyTimerDueInput = {
  roomCode: string;
  now?: number;
  ownerPodId?: string;
};

export type GameStartInput = {
  roomCode: string;
  /** Player id sending GAME_START; must match the room host. */
  senderId: PlayerId;
};

function failure(
  code: GameEngineErrorCode,
  message: string,
): GameEngineFailure {
  return { ok: false, code, message };
}

function roomNotFound(): GameEngineFailure {
  return failure("ROOM_NOT_FOUND", "Room not found.");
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

function parseInteger(raw: string | null, fallback: number): number {
  if (raw === null || raw === "") {
    return fallback;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function parsePlayerId(raw: string | null): PlayerId | null {
  return raw && raw.length > 0 ? (raw as PlayerId) : null;
}

function parseConnectedPlayerIds(values: string[]): PlayerId[] {
  const connected: PlayerId[] = [];

  for (const raw of values) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    if (typeof parsed !== "object" || parsed === null) {
      continue;
    }

    const player = parsed as {
      id?: unknown;
      isConnected?: unknown;
    };

    if (
      typeof player.id === "string" &&
      player.id.length > 0 &&
      player.isConnected !== false
    ) {
      connected.push(player.id as PlayerId);
    }
  }

  return connected;
}

function resolveCountdownMs(countdownMs?: number): number {
  const resolved = countdownMs ?? DEFAULT_LOBBY_COUNTDOWN_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error("Lobby countdown must be a positive number of milliseconds.");
  }

  return Math.trunc(resolved);
}

function selectDrawer(connectedPlayerIds: readonly PlayerId[]): PlayerId {
  if (connectedPlayerIds.length === 0) {
    throw new Error("Cannot choose a drawer without connected players.");
  }

  return connectedPlayerIds[randomInt(connectedPlayerIds.length)];
}

/**
 * Read the authoritative room state from Redis meta + players hash.
 */
export async function readRoomGameState(
  rawRoomCode: string,
): Promise<RoomGameState | null> {
  const roomCode = normalizeRoomCode(rawRoomCode) as RoomCode;
  const redis = getRedis();
  const [
    phaseRaw,
    visibilityRaw,
    hostIdRaw,
    endsAtRaw,
    nextHintAtRaw,
    turnSeqRaw,
    roundRaw,
    totalRoundsRaw,
    drawerIdRaw,
    secretWordRaw,
  ] = await redis.hmget(
    roomMetaKey(roomCode),
    "phase",
    "visibility",
    "hostId",
    "endsAt",
    "nextHintAt",
    "turnSeq",
    "round",
    "totalRounds",
    "drawerId",
    "secretWord",
  );

  if (phaseRaw === null && visibilityRaw === null && hostIdRaw === null) {
    return null;
  }

  const playerValues = await redis.hvals(roomPlayersKey(roomCode));

  return {
    roomCode,
    phase: parsePhase(phaseRaw),
    visibility: visibilityRaw === "private" ? "private" : "public",
    hostId: parsePlayerId(hostIdRaw),
    endsAt: parseOptionalTimestamp(endsAtRaw),
    nextHintAt: parseOptionalTimestamp(nextHintAtRaw),
    turnSeq: parseInteger(turnSeqRaw, 0),
    round: parseInteger(roundRaw, 0),
    totalRounds: parseInteger(totalRoundsRaw, 3),
    drawerId: parsePlayerId(drawerIdRaw),
    secretWord: secretWordRaw ?? "",
    connectedPlayerIds: parseConnectedPlayerIds(playerValues),
  };
}

function mapTransitionFailure(
  code: "ROOM_NOT_FOUND" | "NOT_OWNER" | "STALE",
  roomCode: RoomCode,
  endsAt: number | null,
): GameEngineResult {
  if (code === "STALE" || code === "NOT_OWNER") {
    // Another pod or action already advanced this turn; let the next tick re-read.
    return { ok: true, action: "noop", roomCode, endsAt };
  }

  return roomNotFound();
}

async function cancelLobbyCountdown(
  snapshot: RoomGameState,
  options: { ownerPodId?: string } = {},
): Promise<GameEngineResult> {
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: "lobby",
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "lobby",
    endsAt: null,
    nextHintAt: null,
    ownerPodId: options.ownerPodId,
  });

  if (!transition.ok) {
    return mapTransitionFailure(
      transition.code,
      snapshot.roomCode,
      snapshot.endsAt,
    );
  }

  return {
    ok: true,
    action: "countdown_cancelled",
    roomCode: snapshot.roomCode,
    endsAt: null,
    turnSeq: transition.turnSeq,
  };
}

async function startGameFromLobby(
  snapshot: RoomGameState,
  options: { ownerPodId?: string } = {},
): Promise<GameEngineResult> {
  const drawerId = selectDrawer(snapshot.connectedPlayerIds);
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: "lobby",
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "choosing",
    endsAt: null,
    nextHintAt: null,
    fields: {
      round: 1,
      drawerId,
      secretWord: "",
    },
    ownerPodId: options.ownerPodId,
  });

  if (!transition.ok) {
    return mapTransitionFailure(
      transition.code,
      snapshot.roomCode,
      snapshot.endsAt,
    );
  }

  return {
    ok: true,
    action: "started",
    roomCode: snapshot.roomCode,
    endsAt: null,
    turnSeq: transition.turnSeq,
    round: 1,
    drawerId,
  };
}

/**
 * Re-evaluate lobby admission/countdown state.
 *
 * Call after join/leave/disconnect changes so public rooms arm or cancel their
 * countdown as the connected-player count crosses the 2-player threshold.
 */
export async function syncLobby(
  input: SyncLobbyInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "lobby") {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const now = input.now ?? Date.now();
  const countdownMs = resolveCountdownMs(input.countdownMs);

  if (snapshot.visibility === "private") {
    if (snapshot.endsAt !== null) {
      const cancelled = await cancelLobbyCountdown(snapshot, {
        ownerPodId: input.ownerPodId,
      });

      if (!cancelled.ok) {
        return cancelled;
      }
    }

    return {
      ok: true,
      action: "waiting_for_host",
      roomCode: snapshot.roomCode,
      endsAt: null,
    };
  }

  if (snapshot.connectedPlayerIds.length < MIN_PLAYERS_TO_START) {
    if (snapshot.endsAt !== null) {
      return cancelLobbyCountdown(snapshot, {
        ownerPodId: input.ownerPodId,
      });
    }

    return {
      ok: true,
      action: "waiting_for_players",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  if (snapshot.endsAt === null) {
    const endsAt = now + countdownMs;
    const transition = await transitionRoomState({
      roomCode: snapshot.roomCode,
      expectedPhase: "lobby",
      expectedTurnSeq: snapshot.turnSeq,
      nextPhase: "lobby",
      endsAt,
      nextHintAt: null,
      ownerPodId: input.ownerPodId,
    });

    if (!transition.ok) {
      return mapTransitionFailure(
        transition.code,
        snapshot.roomCode,
        snapshot.endsAt,
      );
    }

    return {
      ok: true,
      action: "countdown_started",
      roomCode: snapshot.roomCode,
      endsAt,
      turnSeq: transition.turnSeq,
    };
  }

  if (snapshot.endsAt <= now) {
    return startGameFromLobby(snapshot, {
      ownerPodId: input.ownerPodId,
    });
  }

  return {
    ok: true,
    action: "countdown_active",
    roomCode: snapshot.roomCode,
    endsAt: snapshot.endsAt,
  };
}

/**
 * Handle an expired public lobby countdown from the timer coordinator.
 * Private rooms never auto-start; they wait for the host's GAME_START.
 */
export async function handleLobbyTimerDue(
  input: LobbyTimerDueInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "lobby") {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const now = input.now ?? Date.now();

  if (snapshot.visibility !== "public") {
    if (snapshot.endsAt !== null) {
      const cancelled = await cancelLobbyCountdown(snapshot, {
        ownerPodId: input.ownerPodId,
      });

      if (!cancelled.ok) {
        return cancelled;
      }
    }

    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: null,
    };
  }

  if (snapshot.connectedPlayerIds.length < MIN_PLAYERS_TO_START) {
    if (snapshot.endsAt !== null) {
      return cancelLobbyCountdown(snapshot, {
        ownerPodId: input.ownerPodId,
      });
    }

    return {
      ok: true,
      action: "waiting_for_players",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  if (snapshot.endsAt === null) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: null,
    };
  }

  if (snapshot.endsAt > now) {
    return {
      ok: true,
      action: "countdown_active",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  return startGameFromLobby(snapshot, {
    ownerPodId: input.ownerPodId,
  });
}

/**
 * Handle a host's GAME_START action. Requires the lobby phase, host identity,
 * and at least 2 connected players. Used by private rooms (and allowed as an
 * early start for public rooms).
 */
export async function handleGameStart(
  input: GameStartInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "lobby") {
    return failure("WRONG_PHASE", "Game can only be started from the lobby.");
  }

  if (snapshot.hostId !== input.senderId) {
    return failure("NOT_HOST", "Only the host can start the game.");
  }

  if (snapshot.connectedPlayerIds.length < MIN_PLAYERS_TO_START) {
    return failure(
      "WRONG_PHASE",
      "At least 2 connected players are required to start the game.",
    );
  }

  return startGameFromLobby(snapshot);
}

/** Dispatch timer coordinator callbacks for the lobby phase. */
export async function handleRoomTimerDue(
  context: TimerCoordinatorRoomContext,
): Promise<GameEngineResult> {
  if (!context.due.includes("phase")) {
    return {
      ok: true,
      action: "noop",
      roomCode: context.roomCode,
      endsAt: context.state.endsAt,
    };
  }

  if (context.state.phase === "lobby") {
    return handleLobbyTimerDue({
      roomCode: context.roomCode,
      now: context.now,
      ownerPodId: context.podId,
    });
  }

  return {
    ok: true,
    action: "noop",
    roomCode: context.roomCode,
    endsAt: context.state.endsAt,
  };
}
