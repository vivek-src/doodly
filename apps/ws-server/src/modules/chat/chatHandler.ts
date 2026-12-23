import { randomUUID } from "node:crypto";
import {
  DEFAULT_GUESS_DURATION_MS,
  MAX_CHAT_MESSAGE_LENGTH,
  calculateTimeBasedGuessPoints,
  containsSecretWord,
  isCloseGuess,
  isExactGuess,
  normalizeGuessText,
  type ClientAction,
  type ErrorCode,
  type GuessResult,
  type PlayerId,
  type RoomCode,
  type ServerEvent,
} from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  publishRoomEvent,
  ROOM_IDLE_TTL_SEC,
  roomChatKey,
  roomMetaKey,
  roomPlayersKey,
  roomScoresKey,
} from "@doodly/redis";
import { handleRoundEnd } from "../game/gameEngine.js";
import {
  readRoomGameState,
  readRoomPlayers,
  type RoomPlayerSnapshot,
} from "../game/gameState.js";
import {
  DRAWER_BONUS_PER_GUESSER,
  haveAllConnectedGuessersGuessed,
} from "../game/roundScoring.js";

export type ChatGuessAction = Extract<ClientAction, { type: "chat:guess" }>;

export type ChatErrorCode = Extract<
  ErrorCode,
  "ROOM_NOT_FOUND" | "NOT_IN_ROOM" | "INVALID_PAYLOAD" | "GUESS_NOT_ALLOWED"
>;

export type ChatActionOutcome =
  | "chat_public"
  | "chat_filtered"
  | "guess_correct"
  | "guess_close"
  | "guess_wrong"
  | "ignored";

export type ChatActionResult =
  | {
      ok: true;
      action: ChatActionOutcome;
      roomCode: RoomCode;
      event: ServerEvent | null;
      allGuessed?: boolean;
      roundEnded?: boolean;
    }
  | { ok: false; code: ChatErrorCode; message: string };

export type ChatGuessInput = {
  roomCode: string;
  senderId: PlayerId;
  text: string;
  /** Override server clock for deterministic tests. */
  now?: number;
};

export type ChatHandlerInput = {
  roomCode: string;
  senderId: PlayerId;
  action: ChatGuessAction;
  now?: number;
};

export type ChatMessageValidationResult =
  | { ok: true; text: string }
  | { ok: false; message: string };

/**
 * Internal Pub/Sub envelopes matching the roomSync plan:
 * - broadcast: every socket in the room
 * - targeted: only the given player's socket (e.g. private close hint)
 * - filtered: only the listed audience (drawer + already-guessed players)
 */
export type ChatRoomEnvelope =
  | { type: "broadcast"; event: ServerEvent }
  | { type: "targeted"; event: ServerEvent; targetPlayerId: PlayerId }
  | {
      type: "filtered";
      event: ServerEvent;
      audiencePlayerIds: PlayerId[];
    };

const DRAWING_PHASE = "drawing";

/** Serialize chat guesses per room in this single-container process. */
const roomLocks = new Map<RoomCode, Promise<void>>();

async function withRoomLock<T>(
  roomCode: RoomCode,
  task: () => Promise<T>,
): Promise<T> {
  const previousTail = roomLocks.get(roomCode) ?? Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const nextTail = previousTail.then(() => gate);
  roomLocks.set(roomCode, nextTail);

  await previousTail;

  try {
    return await task();
  } finally {
    release();

    if (roomLocks.get(roomCode) === nextTail) {
      roomLocks.delete(roomCode);
    }
  }
}

function chatError(code: ChatErrorCode, message: string): ChatActionResult {
  return { ok: false, code, message };
}

function parseRoomCode(raw: string): RoomCode | null {
  try {
    return normalizeRoomCode(raw) as RoomCode;
  } catch {
    return null;
  }
}

/** Trim and validate an incoming chat message / guess. */
export function validateChatMessage(
  rawText: unknown,
): ChatMessageValidationResult {
  if (typeof rawText !== "string") {
    return { ok: false, message: "Chat message must be a string." };
  }

  const text = rawText.trim();

  if (text.length === 0) {
    return { ok: false, message: "Chat message cannot be empty." };
  }

  if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
    return {
      ok: false,
      message: `Chat message cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
    };
  }

  return { ok: true, text };
}

const MAX_CHAT_HISTORY = 100;

async function appendChatHistory(
  roomCode: RoomCode,
  envelope: ChatRoomEnvelope,
): Promise<void> {
  if (envelope.event.type !== "chat:guess_result") {
    return;
  }

  try {
    const redis = getRedis();
    const key = roomChatKey(roomCode);
    await redis
      .multi()
      .rpush(key, JSON.stringify(envelope.event.result))
      .ltrim(key, -MAX_CHAT_HISTORY, -1)
      .expire(key, ROOM_IDLE_TTL_SEC)
      .exec();
  } catch (error) {
    console.error(
      `[chat] Failed to persist chat event for room ${roomCode}`,
      error,
    );
  }
}

async function publishChatEnvelope(
  roomCode: RoomCode,
  envelope: ChatRoomEnvelope,
): Promise<void> {
  await appendChatHistory(roomCode, envelope);

  try {
    await publishRoomEvent(roomCode, envelope);
  } catch (error) {
    console.error(
      `[chat] Failed to publish chat event for room ${roomCode}`,
      error,
    );
  }
}

async function readDrawingDurationMs(
  roomCode: RoomCode,
  endsAt: number | null,
): Promise<number> {
  const redis = getRedis();
  const [durationRaw, startedRaw] = await redis.hmget(
    roomMetaKey(roomCode),
    "drawingDurationMs",
    "drawingStartedAt",
  );
  const duration = Number(durationRaw);

  if (Number.isFinite(duration) && duration > 0) {
    return Math.trunc(duration);
  }

  const startedAt = Number(startedRaw);

  if (
    Number.isFinite(startedAt) &&
    endsAt !== null &&
    endsAt > startedAt
  ) {
    return Math.trunc(endsAt - startedAt);
  }

  return DEFAULT_GUESS_DURATION_MS;
}

type StoredPlayerRecord = Record<string, unknown>;

function parseStoredPlayer(raw: string | null): StoredPlayerRecord | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as StoredPlayerRecord;
    }
  } catch {
    // Fall through to null so the caller can rebuild a minimal record.
  }

  return null;
}

async function patchStoredPlayer(
  roomCode: RoomCode,
  player: RoomPlayerSnapshot,
  patch: Record<string, unknown>,
): Promise<void> {
  const redis = getRedis();
  const playersKey = roomPlayersKey(roomCode);
  const raw =
    typeof redis.hget === "function"
      ? await redis.hget(playersKey, player.id)
      : null;
  const existing = parseStoredPlayer(raw);
  const record: StoredPlayerRecord = existing ?? {
    id: player.id,
    name: player.name,
    isHost: false,
    isConnected: player.isConnected,
    disconnectedAt: null,
    hasGuessed: player.hasGuessed,
    roundScore: player.roundScore ?? 0,
  };

  await redis.hset(
    playersKey,
    player.id,
    JSON.stringify({ ...record, ...patch, id: player.id }),
  );
}

function makeWrongResult(
  player: RoomPlayerSnapshot,
  guess: string,
  now: number,
): GuessResult {
  return {
    id: randomUUID(),
    outcome: "wrong",
    playerId: player.id,
    playerName: player.name,
    guess,
    pointsAwarded: 0,
    createdAt: now,
  };
}

function makeChatEvent(result: GuessResult): ServerEvent {
  return { type: "chat:guess_result", result };
}

async function publishPublicChat(
  roomCode: RoomCode,
  sender: RoomPlayerSnapshot,
  text: string,
  now: number,
  action: "chat_public" | "guess_wrong",
): Promise<ChatActionResult> {
  const event = makeChatEvent(makeWrongResult(sender, text, now));
  await publishChatEnvelope(roomCode, { type: "broadcast", event });

  return {
    ok: true,
    action,
    roomCode,
    event,
  };
}

async function processChatGuess(
  roomCode: RoomCode,
  senderId: PlayerId,
  text: string,
  now: number,
): Promise<ChatActionResult> {
  const snapshot = await readRoomGameState(roomCode);

  if (!snapshot) {
    return chatError("ROOM_NOT_FOUND", "Room not found.");
  }

  const players = await readRoomPlayers(roomCode);
  const sender = players.find((player) => player.id === senderId);

  if (!sender) {
    return chatError("NOT_IN_ROOM", "You are not a member of this room.");
  }

  const isDrawing = snapshot.phase === DRAWING_PHASE;
  const drawerId = snapshot.drawerId;
  const secretWord = snapshot.secretWord;
  const drawer = drawerId
    ? players.find((player) => player.id === drawerId)
    : undefined;

  // Non-drawing phases are ordinary public chat; there is no active guess to
  // evaluate against a secret.
  if (
    !isDrawing ||
    !drawerId ||
    !drawer ||
    normalizeGuessText(secretWord).length === 0
  ) {
    return publishPublicChat(roomCode, sender, text, now, "chat_public");
  }

  // Case 1: the active drawer can never earn points from chat. Ignore any
  // message that would leak the word; otherwise route it as normal chat.
  if (senderId === drawerId) {
    if (containsSecretWord(text, secretWord)) {
      return {
        ok: true,
        action: "ignored",
        roomCode,
        event: null,
      };
    }

    return publishPublicChat(roomCode, sender, text, now, "chat_public");
  }

  // Case 2: already-correct guessers may only chat with the drawer and other
  // already-correct guessers so they cannot spoil the word for everyone else.
  if (sender.hasGuessed) {
    const audience = new Set<PlayerId>([drawerId]);

    for (const player of players) {
      if (player.hasGuessed) {
        audience.add(player.id);
      }
    }

    const event = makeChatEvent(makeWrongResult(sender, text, now));
    await publishChatEnvelope(roomCode, {
      type: "filtered",
      event,
      audiencePlayerIds: [...audience],
    });

    return {
      ok: true,
      action: "chat_filtered",
      roomCode,
      event,
    };
  }

  // Case 3: exact match, normalized for case and whitespace.
  if (isExactGuess(text, secretWord)) {
    const durationMs = await readDrawingDurationMs(roomCode, snapshot.endsAt);
    const pointsAwarded = calculateTimeBasedGuessPoints({
      now,
      endsAt: snapshot.endsAt,
      durationMs,
    });
    const drawerBonus = DRAWER_BONUS_PER_GUESSER;
    const redis = getRedis();
    const scoresKey = roomScoresKey(roomCode);

    // Persist the guessed flag and per-round breakdown so round-end scoring
    // reports the incremental awards without crediting them twice.
    await patchStoredPlayer(roomCode, sender, {
      hasGuessed: true,
      roundScore: (sender.roundScore ?? 0) + pointsAwarded,
    });
    await patchStoredPlayer(roomCode, drawer, {
      roundScore: (drawer.roundScore ?? 0) + drawerBonus,
    });

    await redis.zincrby(scoresKey, pointsAwarded, sender.id);
    await redis.zincrby(scoresKey, drawerBonus, drawer.id);

    const result: GuessResult = {
      id: randomUUID(),
      outcome: "correct",
      playerId: sender.id,
      playerName: sender.name,
      pointsAwarded,
      createdAt: now,
    };
    const event = makeChatEvent(result);

    // Never include the secret or guess text in the public correct-guess
    // event; clients render "<name> guessed the word!" from the outcome.
    await publishChatEnvelope(roomCode, { type: "broadcast", event });

    const updatedPlayers = players.map((player) => {
      if (player.id === sender.id) {
        return {
          ...player,
          hasGuessed: true,
          roundScore: (player.roundScore ?? 0) + pointsAwarded,
        };
      }

      if (player.id === drawer.id) {
        return {
          ...player,
          roundScore: (player.roundScore ?? 0) + drawerBonus,
        };
      }

      return player;
    });
    const allGuessed = haveAllConnectedGuessersGuessed(
      updatedPlayers,
      drawerId,
    );
    let roundEnded = false;

    if (allGuessed) {
      const roundResult = await handleRoundEnd({
        roomCode,
        now,
        reason: "all_guessed",
      });
      roundEnded = roundResult.ok && roundResult.action === "round_ended";
    }

    return {
      ok: true,
      action: "guess_correct",
      roomCode,
      event,
      allGuessed,
      roundEnded,
    };
  }

  // Case 4: close guesses (or messages that contain the secret as a
  // substring) get a private hint and are never posted publicly.
  if (
    isCloseGuess(text, secretWord) ||
    containsSecretWord(text, secretWord)
  ) {
    const result: GuessResult = {
      id: randomUUID(),
      outcome: "close",
      playerId: sender.id,
      playerName: sender.name,
      message: `${sender.name} is close!`,
      pointsAwarded: 0,
      createdAt: now,
    };
    const event = makeChatEvent(result);

    await publishChatEnvelope(roomCode, {
      type: "targeted",
      event,
      targetPlayerId: sender.id,
    });

    return {
      ok: true,
      action: "guess_close",
      roomCode,
      event,
    };
  }

  // Ordinary non-close miss: safe to post publicly as chat.
  return publishPublicChat(roomCode, sender, text, now, "guess_wrong");
}

/**
 * Handle a `chat:guess` action. The secret word and phase are always read
 * authoritatively from Redis; nothing about correctness is trusted from the
 * client.
 */
export async function handleChatGuess(
  input: ChatGuessInput,
): Promise<ChatActionResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return chatError("ROOM_NOT_FOUND", "Room not found.");
  }

  const validation = validateChatMessage(input.text);

  if (!validation.ok) {
    return chatError("INVALID_PAYLOAD", validation.message);
  }

  const now = input.now ?? Date.now();

  return withRoomLock(roomCode, () =>
    processChatGuess(roomCode, input.senderId, validation.text, now),
  );
}

/** Alias for callers that think in terms of chat messages rather than guesses. */
export const handleChatMessage = handleChatGuess;

/** Dispatch a validated chat action to the matching handler. */
export async function handleChatAction(
  input: ChatHandlerInput,
): Promise<ChatActionResult> {
  switch (input.action.type) {
    case "chat:guess":
      return handleChatGuess({
        roomCode: input.roomCode,
        senderId: input.senderId,
        text: input.action.text,
        now: input.now,
      });
  }
}
