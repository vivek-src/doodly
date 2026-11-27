import type {
  ErrorCode,
  GamePhase,
  PlayerId,
  RoomCode,
  RoundSummary,
} from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  roomMetaKey,
  roomPlayersKey,
  roomStrokesKey,
} from "@doodly/redis";

/** Minimum connected players required before a match can start. */
export const MIN_PLAYERS_TO_START = 2;

/** Public lobby countdown before auto-starting a match (~7s). */
export const DEFAULT_LOBBY_COUNTDOWN_MS = 7_000;

/** Deadline for the drawer to choose one of the offered words (~12s). */
export const DEFAULT_CHOICE_DEADLINE_MS = 12_000;

/** Authoritative drawing round duration (~60s). */
export const DEFAULT_DRAWING_DURATION_MS = 60_000;

/** Progressive reveal fractions of the drawing round elapsed time. */
export const DRAWING_HINT_REVEAL_RATIOS: readonly number[] = Object.freeze([
  0.4,
  0.7,
]);

/** Brief round summary screen duration (~5s). */
export const DEFAULT_ROUND_SUMMARY_DURATION_MS = 5_000;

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

export type RoomPlayerSnapshot = {
  id: PlayerId;
  name: string;
  isConnected: boolean;
  hasGuessed: boolean;
};

export type GameEngineErrorCode = Extract<
  ErrorCode,
  | "ROOM_NOT_FOUND"
  | "NOT_HOST"
  | "WRONG_PHASE"
  | "NOT_DRAWER"
  | "INVALID_WORD"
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
  | "started"
  | "choosing_started"
  | "word_picked"
  | "auto_picked"
  | "hint_revealed"
  | "round_ended";

export type GameEngineResult =
  | {
      ok: true;
      action: GameEngineAction;
      roomCode: RoomCode;
      endsAt: number | null;
      turnSeq?: number;
      round?: number;
      drawerId?: PlayerId | null;
      wordChoices?: string[];
      word?: string;
      wordHint?: string | null;
      summary?: RoundSummary;
      drawerBonus?: number;
    }
  | GameEngineFailure;

export type SyncLobbyInput = {
  roomCode: string;
  now?: number;
  /** Override the public lobby countdown duration. */
  countdownMs?: number;
  /** Override the choosing-phase selection deadline. */
  choiceDeadlineMs?: number;
  /** Lease owner when invoked by the timer coordinator. */
  ownerPodId?: string;
};

export type LobbyTimerDueInput = {
  roomCode: string;
  now?: number;
  choiceDeadlineMs?: number;
  ownerPodId?: string;
};

export type GameStartInput = {
  roomCode: string;
  /** Player id sending GAME_START; must match the room host. */
  senderId: PlayerId;
  now?: number;
  choiceDeadlineMs?: number;
};

export type BeginChoosingTurnInput = {
  roomCode: string;
  now?: number;
  choiceDeadlineMs?: number;
  ownerPodId?: string;
};

export type WordPickInput = {
  roomCode: string;
  /** Player id sending WORD_PICK; must match the active drawer. */
  senderId: PlayerId;
  word: string;
  now?: number;
  drawingDurationMs?: number;
  ownerPodId?: string;
};

export type ChoosingTimerDueInput = {
  roomCode: string;
  now?: number;
  drawingDurationMs?: number;
  ownerPodId?: string;
};

export type DrawingHintDueInput = {
  roomCode: string;
  now?: number;
  ownerPodId?: string;
};

export type RoundEndReason = "all_guessed" | "time_up";

export type RoundEndInput = {
  roomCode: string;
  now?: number;
  summaryDurationMs?: number;
  /** Explicit reason; otherwise derived from the players' hasGuessed flags. */
  reason?: RoundEndReason;
  ownerPodId?: string;
};

export type RoundSummaryTimerDueInput = {
  roomCode: string;
  now?: number;
  choiceDeadlineMs?: number;
  ownerPodId?: string;
};

export function resolveCountdownMs(countdownMs?: number): number {
  const resolved = countdownMs ?? DEFAULT_LOBBY_COUNTDOWN_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error("Lobby countdown must be a positive number of milliseconds.");
  }

  return Math.trunc(resolved);
}

export function resolveChoiceDeadlineMs(choiceDeadlineMs?: number): number {
  const resolved = choiceDeadlineMs ?? DEFAULT_CHOICE_DEADLINE_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Word selection deadline must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
}

export function resolveDrawingDurationMs(drawingDurationMs?: number): number {
  const resolved = drawingDurationMs ?? DEFAULT_DRAWING_DURATION_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Drawing duration must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
}

export function resolveRoundSummaryDurationMs(
  summaryDurationMs?: number,
): number {
  const resolved = summaryDurationMs ?? DEFAULT_ROUND_SUMMARY_DURATION_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Round summary duration must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
}

export function failure(
  code: GameEngineErrorCode,
  message: string,
): GameEngineFailure {
  return { ok: false, code, message };
}

export function roomNotFound(): GameEngineFailure {
  return failure("ROOM_NOT_FOUND", "Room not found.");
}

export function noopResult(
  roomCode: RoomCode,
  endsAt: number | null,
): GameEngineResult {
  return {
    ok: true,
    action: "noop",
    roomCode,
    endsAt,
  };
}

export function mapTransitionFailure(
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

function parsePlayerIdList(raw: string | null): PlayerId[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(
      (value): value is PlayerId =>
        typeof value === "string" && value.length > 0,
    );
  } catch {
    return [];
  }
}

function parseWordList(raw: string | null): string[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  } catch {
    return [];
  }
}

function parseNumberList(raw: string | null): number[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(
      (value): value is number =>
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 0,
    );
  } catch {
    return [];
  }
}

export async function readRoomTurnOrder(
  roomCode: RoomCode,
): Promise<PlayerId[]> {
  const [raw] = await getRedis().hmget(roomMetaKey(roomCode), "turnOrder");
  return parsePlayerIdList(raw);
}

export async function readRoomWordChoices(
  roomCode: RoomCode,
): Promise<string[]> {
  const [raw] = await getRedis().hmget(roomMetaKey(roomCode), "wordChoices");
  return parseWordList(raw);
}

export async function readDrawingHintState(
  roomCode: RoomCode,
): Promise<{ revealedIndexes: number[]; hintSchedule: number[] }> {
  const [revealedRaw, scheduleRaw] = await getRedis().hmget(
    roomMetaKey(roomCode),
    "revealedIndexes",
    "hintSchedule",
  );

  return {
    revealedIndexes: parseNumberList(revealedRaw),
    hintSchedule: parseNumberList(scheduleRaw),
  };
}

export function mergeConnectedIntoTurnOrder(
  storedTurnOrder: readonly PlayerId[],
  connectedPlayerIds: readonly PlayerId[],
): PlayerId[] {
  const turnOrder = [...storedTurnOrder];

  for (const playerId of connectedPlayerIds) {
    if (!turnOrder.includes(playerId)) {
      turnOrder.push(playerId);
    }
  }

  return turnOrder;
}

/**
 * Pick the next connected drawer in turn order, skipping disconnected players.
 *
 * When `currentDrawerId` is null (match start) the first connected player is
 * selected. Otherwise scanning resumes after the current drawer and wraps.
 * Newly connected players not yet in the stored order are appended.
 */
export function selectNextDrawer(
  snapshot: RoomGameState,
  storedTurnOrder: readonly PlayerId[],
): { drawerId: PlayerId; turnOrder: PlayerId[] } | null {
  const connected = snapshot.connectedPlayerIds;

  if (connected.length === 0) {
    return null;
  }

  const connectedSet = new Set(connected);
  const turnOrder = mergeConnectedIntoTurnOrder(storedTurnOrder, connected);

  if (turnOrder.length === 0) {
    return null;
  }

  const currentIndex = snapshot.drawerId
    ? turnOrder.indexOf(snapshot.drawerId)
    : -1;
  const startIndex = currentIndex >= 0 ? currentIndex + 1 : 0;

  for (let offset = 0; offset < turnOrder.length; offset += 1) {
    const candidate = turnOrder[(startIndex + offset) % turnOrder.length];

    if (connectedSet.has(candidate)) {
      return { drawerId: candidate, turnOrder };
    }
  }

  return null;
}

export function hasNextConnectedInRound(
  turnOrder: readonly PlayerId[],
  connectedPlayerIds: readonly PlayerId[],
  currentDrawerId: PlayerId | null,
): boolean {
  const connectedSet = new Set(connectedPlayerIds);
  const currentIndex = currentDrawerId
    ? turnOrder.indexOf(currentDrawerId)
    : -1;

  return turnOrder.some(
    (playerId, index) => index > currentIndex && connectedSet.has(playerId),
  );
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

function parseRoomPlayers(values: readonly string[]): RoomPlayerSnapshot[] {
  const players: RoomPlayerSnapshot[] = [];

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
      name?: unknown;
      isConnected?: unknown;
      hasGuessed?: unknown;
    };

    if (typeof player.id !== "string" || player.id.length === 0) {
      continue;
    }

    players.push({
      id: player.id as PlayerId,
      name:
        typeof player.name === "string" && player.name.length > 0
          ? player.name
          : (player.id as string),
      isConnected: player.isConnected !== false,
      hasGuessed: player.hasGuessed === true,
    });
  }

  return players;
}

export async function readRoomPlayers(
  roomCode: RoomCode,
): Promise<RoomPlayerSnapshot[]> {
  const values = await getRedis().hvals(roomPlayersKey(roomCode));
  return parseRoomPlayers(values);
}

export async function resetDrawingRound(roomCode: RoomCode): Promise<void> {
  const redis = getRedis();
  const playersKey = roomPlayersKey(roomCode);
  const rawPlayers = await redis.hgetall(playersKey);
  const entries: Array<[string, string]> = Array.isArray(rawPlayers)
    ? rawPlayers.reduce<Array<[string, string]>>((pairs, value, index, all) => {
        if (index % 2 === 0 && typeof all[index + 1] === "string") {
          pairs.push([String(value), String(all[index + 1])]);
        }
        return pairs;
      }, [])
    : Object.entries(rawPlayers ?? {});

  for (const [playerId, rawPlayer] of entries) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(rawPlayer);
    } catch {
      continue;
    }

    if (typeof parsed !== "object" || parsed === null) {
      continue;
    }

    const player = parsed as { hasGuessed?: unknown };

    if (player.hasGuessed === false) {
      continue;
    }

    await redis.hset(
      playersKey,
      playerId,
      JSON.stringify({ ...player, hasGuessed: false }),
    );
  }

  await redis.del(roomStrokesKey(roomCode));
}
