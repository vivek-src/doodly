import { randomInt } from "node:crypto";
import type {
  ErrorCode,
  GamePhase,
  PlayerId,
  RoomCode,
  RoundSummary,
  ServerEvent,
} from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  publishRoomEvent,
  roomMetaKey,
  roomPlayersKey,
  roomScoresKey,
  roomStrokesKey,
} from "@doodly/redis";
import { getSocketByPlayer } from "../../ws/registry";
import { sendEvent } from "../../ws/send";
import {
  transitionRoomState,
  type TimerCoordinatorRoomContext,
} from "./timerLease";
import { markWordUsed, pickWordChoices } from "./wordBank";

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

/** Points awarded to each guesser who identified the secret word. */
export const GUESSER_ROUND_POINTS = 100;

/** Drawer bonus awarded per correct guesser in the round. */
export const DRAWER_BONUS_PER_GUESSER = 50;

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

function resolveChoiceDeadlineMs(choiceDeadlineMs?: number): number {
  const resolved = choiceDeadlineMs ?? DEFAULT_CHOICE_DEADLINE_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Word selection deadline must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
}

function resolveDrawingDurationMs(drawingDurationMs?: number): number {
  const resolved = drawingDurationMs ?? DEFAULT_DRAWING_DURATION_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Drawing duration must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
}

function resolveRoundSummaryDurationMs(summaryDurationMs?: number): number {
  const resolved =
    summaryDurationMs ?? DEFAULT_ROUND_SUMMARY_DURATION_MS;

  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(
      "Round summary duration must be a positive number of milliseconds.",
    );
  }

  return Math.trunc(resolved);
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

async function readRoomTurnOrder(roomCode: RoomCode): Promise<PlayerId[]> {
  const [raw] = await getRedis().hmget(roomMetaKey(roomCode), "turnOrder");
  return parsePlayerIdList(raw);
}

async function readRoomWordChoices(roomCode: RoomCode): Promise<string[]> {
  const [raw] = await getRedis().hmget(roomMetaKey(roomCode), "wordChoices");
  return parseWordList(raw);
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

async function readDrawingHintState(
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

function isMaskableLetter(char: string): boolean {
  return /[a-z]/i.test(char);
}

/**
 * Build the public masked word hint, e.g. "cat" -> "_ _ _".
 * Spaces and hyphens are preserved, and revealed letter positions show their
 * actual character.
 */
export function buildWordHint(
  word: string,
  revealedIndexes: readonly number[] = [],
): string {
  const revealed = new Set(revealedIndexes);

  return [...word]
    .map((char, index) => {
      if (!isMaskableLetter(char)) {
        return char;
      }

      return revealed.has(index) ? char : "_";
    })
    .join(" ");
}

function getUnrevealedLetterIndexes(
  word: string,
  revealedIndexes: readonly number[],
): number[] {
  const revealed = new Set(revealedIndexes);
  const indexes: number[] = [];

  for (let index = 0; index < word.length; index += 1) {
    if (isMaskableLetter(word[index]) && !revealed.has(index)) {
      indexes.push(index);
    }
  }

  return indexes;
}

/**
 * Pick the next connected drawer in turn order, skipping disconnected players.
 *
 * When `currentDrawerId` is null (match start) the first connected player is
 * selected. Otherwise scanning resumes after the current drawer and wraps.
 * Newly connected players not yet in the stored order are appended.
 */
function selectNextDrawer(
  snapshot: RoomGameState,
  storedTurnOrder: readonly PlayerId[],
): { drawerId: PlayerId; turnOrder: PlayerId[] } | null {
  const connected = snapshot.connectedPlayerIds;

  if (connected.length === 0) {
    return null;
  }

  const connectedSet = new Set(connected);
  const turnOrder = [...storedTurnOrder];

  for (const playerId of connected) {
    if (!turnOrder.includes(playerId)) {
      turnOrder.push(playerId);
    }
  }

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

type RoomPlayerSnapshot = {
  id: PlayerId;
  name: string;
  isConnected: boolean;
  hasGuessed: boolean;
};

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

async function readRoomPlayers(
  roomCode: RoomCode,
): Promise<RoomPlayerSnapshot[]> {
  const values = await getRedis().hvals(roomPlayersKey(roomCode));
  return parseRoomPlayers(values);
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

type TargetedRoomEnvelope = {
  type: "targeted";
  event: ServerEvent;
  targetPlayerId: PlayerId;
};

async function deliverWordChoices(
  roomCode: RoomCode,
  drawerId: PlayerId,
  words: string[],
): Promise<void> {
  const event: ServerEvent = { type: "word:choices", words };
  const localSocket = getSocketByPlayer(drawerId);

  if (localSocket) {
    const outcome = sendEvent(localSocket.ws, event);

    if (outcome === "sent") {
      return;
    }
  }

  const envelope: TargetedRoomEnvelope = {
    type: "targeted",
    event,
    targetPlayerId: drawerId,
  };

  try {
    await publishRoomEvent(roomCode, envelope);
  } catch (error) {
    console.error(
      `[game] Failed to deliver word choices for room ${roomCode}`,
      error,
    );
  }
}

type BroadcastRoomEnvelope = {
  type: "broadcast";
  event: ServerEvent;
};

async function publishPhaseChanged(
  roomCode: RoomCode,
  event: Extract<ServerEvent, { type: "phase:changed" }>,
): Promise<void> {
  const envelope: BroadcastRoomEnvelope = { type: "broadcast", event };

  try {
    await publishRoomEvent(roomCode, envelope);
  } catch (error) {
    console.error(
      `[game] Failed to publish phase change for room ${roomCode}`,
      error,
    );
  }
}

async function publishRoundSummary(
  roomCode: RoomCode,
  summary: RoundSummary,
): Promise<void> {
  const event: Extract<ServerEvent, { type: "round:summary" }> = {
    type: "round:summary",
    summary,
  };
  const envelope: BroadcastRoomEnvelope = { type: "broadcast", event };

  try {
    await publishRoomEvent(roomCode, envelope);
  } catch (error) {
    console.error(
      `[game] Failed to publish round summary for room ${roomCode}`,
      error,
    );
  }
}

async function resetDrawingRound(roomCode: RoomCode): Promise<void> {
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

function buildDrawingHintSchedule(
  startAt: number,
  durationMs: number,
  letterCount: number,
): { nextHintAt: number | null; remainingHints: number[] } {
  const maxReveals = Math.min(
    DRAWING_HINT_REVEAL_RATIOS.length,
    Math.max(0, letterCount - 1),
  );
  const hintTimes = DRAWING_HINT_REVEAL_RATIOS.slice(0, maxReveals).map(
    (ratio) => startAt + Math.round(durationMs * ratio),
  );

  return {
    nextHintAt: hintTimes[0] ?? null,
    remainingHints: hintTimes.slice(1),
  };
}

async function finishWordSelection(
  snapshot: RoomGameState,
  input: {
    action: "word_picked" | "auto_picked";
    word: string;
    now: number;
    drawingDurationMs?: number;
    ownerPodId?: string;
  },
): Promise<GameEngineResult> {
  const word = input.word;
  const drawingDurationMs = resolveDrawingDurationMs(input.drawingDurationMs);
  const endsAt = input.now + drawingDurationMs;
  const letterCount = [...word].filter(isMaskableLetter).length;
  const hintSchedule = buildDrawingHintSchedule(
    input.now,
    drawingDurationMs,
    letterCount,
  );
  const wordHint = buildWordHint(word);
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: "choosing",
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "drawing",
    endsAt,
    nextHintAt: hintSchedule.nextHintAt,
    fields: {
      secretWord: word,
      wordChoices: "",
      revealedIndexes: "[]",
      hintSchedule: JSON.stringify(hintSchedule.remainingHints),
    },
    ownerPodId: input.ownerPodId,
  });

  if (!transition.ok) {
    return mapTransitionFailure(
      transition.code,
      snapshot.roomCode,
      snapshot.endsAt,
    );
  }

  await resetDrawingRound(snapshot.roomCode);
  await markWordUsed({ roomCode: snapshot.roomCode, word });
  await publishPhaseChanged(snapshot.roomCode, {
    type: "phase:changed",
    phase: "drawing",
    round: snapshot.round,
    totalRounds: snapshot.totalRounds,
    drawerId: snapshot.drawerId,
    phaseEndsAt: endsAt,
    wordHint,
  });

  return {
    ok: true,
    action: input.action,
    roomCode: snapshot.roomCode,
    endsAt,
    turnSeq: transition.turnSeq,
    round: snapshot.round,
    drawerId: snapshot.drawerId,
    word,
    wordHint,
  };
}

type StartChoosingOptions = {
  expectedPhase: GamePhase;
  round: number;
  action: "started" | "choosing_started";
  now: number;
  choiceDeadlineMs: number;
  ownerPodId?: string;
};

async function startChoosingFromSnapshot(
  snapshot: RoomGameState,
  options: StartChoosingOptions,
): Promise<GameEngineResult> {
  const storedTurnOrder = await readRoomTurnOrder(snapshot.roomCode);
  const selection = selectNextDrawer(snapshot, storedTurnOrder);

  if (!selection) {
    return failure(
      "WRONG_PHASE",
      "At least one connected player is required to start choosing.",
    );
  }

  const wordChoices = await pickWordChoices({ roomCode: snapshot.roomCode });
  const endsAt = options.now + options.choiceDeadlineMs;
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: options.expectedPhase,
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "choosing",
    endsAt,
    nextHintAt: null,
    fields: {
      round: options.round,
      drawerId: selection.drawerId,
      secretWord: "",
      wordChoices: JSON.stringify(wordChoices),
      turnOrder: JSON.stringify(selection.turnOrder),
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

  await deliverWordChoices(
    snapshot.roomCode,
    selection.drawerId,
    wordChoices,
  );

  return {
    ok: true,
    action: options.action,
    roomCode: snapshot.roomCode,
    endsAt,
    turnSeq: transition.turnSeq,
    round: options.round,
    drawerId: selection.drawerId,
    wordChoices,
  };
}

async function startGameFromLobby(
  snapshot: RoomGameState,
  options: {
    ownerPodId?: string;
    now?: number;
    choiceDeadlineMs?: number;
  } = {},
): Promise<GameEngineResult> {
  return startChoosingFromSnapshot(snapshot, {
    expectedPhase: "lobby",
    round: 1,
    action: "started",
    now: options.now ?? Date.now(),
    choiceDeadlineMs: resolveChoiceDeadlineMs(options.choiceDeadlineMs),
    ownerPodId: options.ownerPodId,
  });
}

/**
 * Advance the turn order into a new choosing phase.
 *
 * Used after round summaries (and safe to call from the lobby) to select the
 * next connected drawer, sample fresh word choices, and start the selection
 * deadline.
 */
export async function beginChoosingTurn(
  input: BeginChoosingTurnInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "lobby" && snapshot.phase !== "round_summary") {
    return failure(
      "WRONG_PHASE",
      "Choosing can only start from the lobby or round summary.",
    );
  }

  return startChoosingFromSnapshot(snapshot, {
    expectedPhase: snapshot.phase,
    round: snapshot.phase === "lobby" ? 1 : Math.max(1, snapshot.round),
    action: "choosing_started",
    now: input.now ?? Date.now(),
    choiceDeadlineMs: resolveChoiceDeadlineMs(input.choiceDeadlineMs),
    ownerPodId: input.ownerPodId,
  });
}

/**
 * Handle the drawer's WORD_PICK action. The chosen word must be one of the
 * server-issued choices. On success the room moves to the drawing phase, the
 * chosen word is stored as the secret, and it is recorded as used.
 */
export async function handleWordPick(
  input: WordPickInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "choosing") {
    return failure("WRONG_PHASE", "Words can only be picked while choosing.");
  }

  if (snapshot.drawerId !== input.senderId) {
    return failure("NOT_DRAWER", "Only the active drawer can pick a word.");
  }

  const choices = await readRoomWordChoices(snapshot.roomCode);
  const word = input.word.trim().toLowerCase();

  if (!word || !choices.includes(word)) {
    return failure("INVALID_WORD", "Choose one of the offered words.");
  }

  return finishWordSelection(snapshot, {
    action: "word_picked",
    word,
    now: input.now ?? Date.now(),
    drawingDurationMs: input.drawingDurationMs,
    ownerPodId: input.ownerPodId,
  });
}

/**
 * Auto-pick a server-side word when the choosing deadline expires so a room
 * cannot stall waiting for an absent or slow drawer.
 */
export async function handleChoosingTimerDue(
  input: ChoosingTimerDueInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "choosing") {
    return {
      ok: true,
      action: "noop",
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

  const now = input.now ?? Date.now();

  if (snapshot.endsAt > now) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  let choices = await readRoomWordChoices(snapshot.roomCode);

  if (choices.length === 0) {
    choices = await pickWordChoices({ roomCode: snapshot.roomCode });
  }

  const word = choices[randomInt(choices.length)];

  return finishWordSelection(snapshot, {
    action: "auto_picked",
    word,
    now,
    drawingDurationMs: input.drawingDurationMs,
    ownerPodId: input.ownerPodId,
  });
}

/**
 * Handle a scheduled progressive letter reveal during the drawing phase.
 * Reveals one random unrevealed letter and advances/clears the hint schedule
 * without ever revealing the entire word.
 */
export async function handleDrawingHintDue(
  input: DrawingHintDueInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "drawing") {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  if (snapshot.nextHintAt === null) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const now = input.now ?? Date.now();

  if (
    snapshot.nextHintAt > now ||
    (snapshot.endsAt !== null && now >= snapshot.endsAt)
  ) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const { revealedIndexes, hintSchedule } = await readDrawingHintState(
    snapshot.roomCode,
  );
  const unrevealed = getUnrevealedLetterIndexes(
    snapshot.secretWord,
    revealedIndexes,
  );
  const remainingHints = hintSchedule.slice(1);
  const nextHintAt = hintSchedule[0] ?? null;

  if (unrevealed.length <= 1) {
    if (nextHintAt !== null || hintSchedule.length > 0) {
      const cleared = await transitionRoomState({
        roomCode: snapshot.roomCode,
        expectedPhase: "drawing",
        expectedTurnSeq: snapshot.turnSeq,
        nextPhase: "drawing",
        endsAt: snapshot.endsAt,
        nextHintAt: null,
        fields: {
          hintSchedule: "[]",
        },
        ownerPodId: input.ownerPodId,
      });

      if (!cleared.ok) {
        return mapTransitionFailure(
          cleared.code,
          snapshot.roomCode,
          snapshot.endsAt,
        );
      }
    }

    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const revealIndex = unrevealed[randomInt(unrevealed.length)];
  const nextRevealedIndexes = [...revealedIndexes, revealIndex].sort(
    (a, b) => a - b,
  );
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: "drawing",
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "drawing",
    endsAt: snapshot.endsAt,
    nextHintAt,
    fields: {
      revealedIndexes: JSON.stringify(nextRevealedIndexes),
      hintSchedule: JSON.stringify(remainingHints),
    },
    ownerPodId: input.ownerPodId,
  });

  if (!transition.ok) {
    return mapTransitionFailure(
      transition.code,
      snapshot.roomCode,
      snapshot.endsAt,
    );
  }

  const wordHint = buildWordHint(snapshot.secretWord, nextRevealedIndexes);
  await publishPhaseChanged(snapshot.roomCode, {
    type: "phase:changed",
    phase: "drawing",
    round: snapshot.round,
    totalRounds: snapshot.totalRounds,
    drawerId: snapshot.drawerId,
    phaseEndsAt: snapshot.endsAt,
    wordHint,
  });

  return {
    ok: true,
    action: "hint_revealed",
    roomCode: snapshot.roomCode,
    endsAt: snapshot.endsAt,
    turnSeq: transition.turnSeq,
    round: snapshot.round,
    drawerId: snapshot.drawerId,
    wordHint,
  };
}

/**
 * Finish the active drawing round: reveal the word, compute score deltas and
 * the drawer bonus, persist scores, and hold a brief round summary screen.
 */
export async function handleRoundEnd(
  input: RoundEndInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "drawing") {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  if (!snapshot.drawerId) {
    return failure("WRONG_PHASE", "Drawing round has no active drawer.");
  }

  const drawerId = snapshot.drawerId;
  const players = await readRoomPlayers(snapshot.roomCode);
  const connectedGuessers = players.filter(
    (player) => player.id !== drawerId && player.isConnected,
  );
  const allGuessed =
    connectedGuessers.length > 0 &&
    connectedGuessers.every((player) => player.hasGuessed);
  const now = input.now ?? Date.now();
  const reason: RoundEndReason =
    input.reason ?? (allGuessed ? "all_guessed" : "time_up");

  if (
    reason === "time_up" &&
    snapshot.endsAt !== null &&
    now < snapshot.endsAt
  ) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const correctGuesserIds = new Set(
    players
      .filter(
        (player) =>
          player.id !== drawerId && player.hasGuessed,
      )
      .map((player) => player.id),
  );
  const drawerBonus =
    correctGuesserIds.size * DRAWER_BONUS_PER_GUESSER;
  const summaryDurationMs = resolveRoundSummaryDurationMs(
    input.summaryDurationMs,
  );
  const endsAt = now + summaryDurationMs;
  const transition = await transitionRoomState({
    roomCode: snapshot.roomCode,
    expectedPhase: "drawing",
    expectedTurnSeq: snapshot.turnSeq,
    nextPhase: "round_summary",
    endsAt,
    nextHintAt: null,
    fields: {
      revealedIndexes: "[]",
      hintSchedule: "[]",
    },
    ownerPodId: input.ownerPodId,
  });

  if (!transition.ok) {
    return mapTransitionFailure(
      transition.code,
      snapshot.roomCode,
      snapshot.endsAt,
    );
  }

  const redis = getRedis();
  const scoresKey = roomScoresKey(snapshot.roomCode);
  const results: RoundSummary["results"] = [];

  for (const player of players) {
    let pointsGained = 0;

    if (player.id === drawerId) {
      pointsGained = drawerBonus;
    } else if (correctGuesserIds.has(player.id)) {
      pointsGained = GUESSER_ROUND_POINTS;
    }

    const rawScore = await redis.zincrby(
      scoresKey,
      pointsGained,
      player.id,
    );
    const totalScore = Math.max(0, Math.trunc(Number(rawScore) || 0));

    results.push({
      playerId: player.id,
      name: player.name,
      pointsGained,
      totalScore,
    });
  }

  const summary: RoundSummary = {
    round: snapshot.round,
    word: snapshot.secretWord,
    drawerId,
    reason,
    results,
  };

  await publishPhaseChanged(snapshot.roomCode, {
    type: "phase:changed",
    phase: "round_summary",
    round: snapshot.round,
    totalRounds: snapshot.totalRounds,
    drawerId,
    phaseEndsAt: endsAt,
    wordHint: null,
  });
  await publishRoundSummary(snapshot.roomCode, summary);

  return {
    ok: true,
    action: "round_ended",
    roomCode: snapshot.roomCode,
    endsAt,
    turnSeq: transition.turnSeq,
    round: snapshot.round,
    drawerId,
    word: snapshot.secretWord,
    summary,
    drawerBonus,
  };
}

/**
 * Advance from the brief round summary screen to the next choosing turn.
 * Wraps to the next round after the last connected drawer in turn order.
 */
export async function handleRoundSummaryTimerDue(
  input: RoundSummaryTimerDueInput,
): Promise<GameEngineResult> {
  const snapshot = await readRoomGameState(input.roomCode);

  if (!snapshot) {
    return roomNotFound();
  }

  if (snapshot.phase !== "round_summary") {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const now = input.now ?? Date.now();

  if (snapshot.endsAt === null || snapshot.endsAt > now) {
    return {
      ok: true,
      action: "noop",
      roomCode: snapshot.roomCode,
      endsAt: snapshot.endsAt,
    };
  }

  const storedTurnOrder = await readRoomTurnOrder(snapshot.roomCode);
  const turnOrder = [...storedTurnOrder];

  for (const playerId of snapshot.connectedPlayerIds) {
    if (!turnOrder.includes(playerId)) {
      turnOrder.push(playerId);
    }
  }

  const connectedSet = new Set(snapshot.connectedPlayerIds);
  const currentIndex = snapshot.drawerId
    ? turnOrder.indexOf(snapshot.drawerId)
    : -1;
  const hasNextInRound = turnOrder.some(
    (playerId, index) =>
      index > currentIndex && connectedSet.has(playerId),
  );
  const baseRound = Math.max(1, snapshot.round);
  const nextRound = hasNextInRound ? baseRound : baseRound + 1;

  return startChoosingFromSnapshot(snapshot, {
    expectedPhase: "round_summary",
    round: nextRound,
    action: "choosing_started",
    now,
    choiceDeadlineMs: resolveChoiceDeadlineMs(input.choiceDeadlineMs),
    ownerPodId: input.ownerPodId,
  });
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
      now,
      choiceDeadlineMs: input.choiceDeadlineMs,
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
    now,
    choiceDeadlineMs: input.choiceDeadlineMs,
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

  return startGameFromLobby(snapshot, {
    now: input.now,
    choiceDeadlineMs: input.choiceDeadlineMs,
  });
}

/** Dispatch timer coordinator callbacks for all timed game phases. */
export async function handleRoomTimerDue(
  context: TimerCoordinatorRoomContext,
): Promise<GameEngineResult> {
  if (context.state.phase === "drawing") {
    if (context.due.includes("phase")) {
      return handleRoundEnd({
        roomCode: context.roomCode,
        now: context.now,
        ownerPodId: context.podId,
      });
    }

    if (context.due.includes("hint")) {
      return handleDrawingHintDue({
        roomCode: context.roomCode,
        now: context.now,
        ownerPodId: context.podId,
      });
    }
  }

  if (context.state.phase === "round_summary") {
    if (context.due.includes("phase")) {
      return handleRoundSummaryTimerDue({
        roomCode: context.roomCode,
        now: context.now,
        ownerPodId: context.podId,
      });
    }
  }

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

  if (context.state.phase === "choosing") {
    return handleChoosingTimerDue({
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
