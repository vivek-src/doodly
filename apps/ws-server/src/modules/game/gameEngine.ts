import { randomInt } from "node:crypto";
import type { GamePhase, RoundSummary } from "@doodly/shared";
import { transitionRoomState, type TimerCoordinatorRoomContext } from "./timerLease";
import { markWordUsed, pickWordChoices } from "./wordBank";
import {
  DEFAULT_CHOICE_DEADLINE_MS,
  DEFAULT_DRAWING_DURATION_MS,
  DEFAULT_LOBBY_COUNTDOWN_MS,
  DEFAULT_ROUND_SUMMARY_DURATION_MS,
  DRAWING_HINT_REVEAL_RATIOS,
  MIN_PLAYERS_TO_START,
  failure,
  hasNextConnectedInRound,
  mapTransitionFailure,
  mergeConnectedIntoTurnOrder,
  noopResult,
  readDrawingHintState,
  readRoomGameState,
  readRoomPlayers,
  readRoomTurnOrder,
  readRoomWordChoices,
  resetDrawingRound,
  resolveChoiceDeadlineMs,
  resolveCountdownMs,
  resolveDrawingDurationMs,
  resolveRoundSummaryDurationMs,
  roomNotFound,
  selectNextDrawer,
} from "./gameState";
import type {
  BeginChoosingTurnInput,
  ChoosingTimerDueInput,
  DrawingHintDueInput,
  GameEngineResult,
  GameStartInput,
  LobbyTimerDueInput,
  RoomGameState,
  RoundEndInput,
  RoundEndReason,
  RoundSummaryTimerDueInput,
  SyncLobbyInput,
  WordPickInput,
} from "./gameState";
import {
  deliverWordChoices,
  publishPhaseChanged,
  publishRoundSummary,
} from "./gameEvents";
import {
  DRAWER_BONUS_PER_GUESSER,
  GUESSER_ROUND_POINTS,
  applyRoundScores,
  haveAllConnectedGuessersGuessed,
} from "./roundScoring";
import {
  buildDrawingHintSchedule,
  buildWordHint,
  countMaskableLetters,
  getUnrevealedLetterIndexes,
} from "./wordHint";

export {
  DEFAULT_CHOICE_DEADLINE_MS,
  DEFAULT_DRAWING_DURATION_MS,
  DEFAULT_LOBBY_COUNTDOWN_MS,
  DEFAULT_ROUND_SUMMARY_DURATION_MS,
  DRAWING_HINT_REVEAL_RATIOS,
  MIN_PLAYERS_TO_START,
  readRoomGameState,
} from "./gameState";
export type {
  BeginChoosingTurnInput,
  ChoosingTimerDueInput,
  DrawingHintDueInput,
  GameEngineAction,
  GameEngineErrorCode,
  GameEngineFailure,
  GameEngineResult,
  GameStartInput,
  LobbyTimerDueInput,
  RoomGameState,
  RoomVisibility,
  RoundEndInput,
  RoundEndReason,
  RoundSummaryTimerDueInput,
  SyncLobbyInput,
  WordPickInput,
} from "./gameState";
export { buildWordHint } from "./wordHint";
export {
  DRAWER_BONUS_PER_GUESSER,
  GUESSER_ROUND_POINTS,
} from "./roundScoring";

/* -------------------------------------------------------------------------- */
/* Lobby                                                                      */
/* -------------------------------------------------------------------------- */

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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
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

    return noopResult(snapshot.roomCode, null);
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
    return noopResult(snapshot.roomCode, null);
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

/* -------------------------------------------------------------------------- */
/* Choosing                                                                   */
/* -------------------------------------------------------------------------- */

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
  const letterCount = countMaskableLetters(word);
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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  if (snapshot.endsAt === null) {
    return noopResult(snapshot.roomCode, null);
  }

  const now = input.now ?? Date.now();

  if (snapshot.endsAt > now) {
    return noopResult(snapshot.roomCode, snapshot.endsAt);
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

/* -------------------------------------------------------------------------- */
/* Drawing & round summary                                                    */
/* -------------------------------------------------------------------------- */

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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  if (snapshot.nextHintAt === null) {
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  const now = input.now ?? Date.now();

  if (
    snapshot.nextHintAt > now ||
    (snapshot.endsAt !== null && now >= snapshot.endsAt)
  ) {
    return noopResult(snapshot.roomCode, snapshot.endsAt);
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

    return noopResult(snapshot.roomCode, snapshot.endsAt);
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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  if (!snapshot.drawerId) {
    return failure("WRONG_PHASE", "Drawing round has no active drawer.");
  }

  const drawerId = snapshot.drawerId;
  const players = await readRoomPlayers(snapshot.roomCode);
  const allGuessed = haveAllConnectedGuessersGuessed(players, drawerId);
  const now = input.now ?? Date.now();
  const reason: RoundEndReason =
    input.reason ?? (allGuessed ? "all_guessed" : "time_up");

  if (
    reason === "time_up" &&
    snapshot.endsAt !== null &&
    now < snapshot.endsAt
  ) {
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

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

  const { results, drawerBonus } = await applyRoundScores(
    snapshot.roomCode,
    players,
    drawerId,
  );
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
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  const now = input.now ?? Date.now();

  if (snapshot.endsAt === null || snapshot.endsAt > now) {
    return noopResult(snapshot.roomCode, snapshot.endsAt);
  }

  const storedTurnOrder = await readRoomTurnOrder(snapshot.roomCode);
  const turnOrder = mergeConnectedIntoTurnOrder(
    storedTurnOrder,
    snapshot.connectedPlayerIds,
  );
  const hasNextInRound = hasNextConnectedInRound(
    turnOrder,
    snapshot.connectedPlayerIds,
    snapshot.drawerId,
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

/* -------------------------------------------------------------------------- */
/* Timer coordinator dispatch                                                 */
/* -------------------------------------------------------------------------- */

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
