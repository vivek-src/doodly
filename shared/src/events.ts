import { z } from "zod";
import { MAX_CHAT_MESSAGE_LENGTH } from "./gameLogic.js";

/** Number of words offered to the drawer each round. */
export const WORD_CHOICE_COUNT = 3;

export const roomCodeSchema = z
  .string()
  .regex(
    /^[A-Z0-9]{4,6}$/,
    "Room code must be 4 to 6 uppercase letters or numbers.",
  );

export const playerIdSchema = z.string().min(1);

export const playerNameSchema = z.string().trim().min(2).max(20);

export const playerSchema = z.object({
  id: playerIdSchema,
  name: playerNameSchema,
  score: z.number().int().min(0),
  isHost: z.boolean(),
  isConnected: z.boolean(),
});

export const gamePhaseSchema = z.enum([
  "lobby",
  "choosing",
  "drawing",
  "round_summary",
  "game_over",
]);

export const toolSchema = z.enum(["pen", "eraser"]);

export const pointSchema = z.object({
  /** Normalized against canvas width: 0 (left) to 1 (right). */
  x: z.number().min(0).max(1),
  /** Normalized against canvas height: 0 (top) to 1 (bottom). */
  y: z.number().min(0).max(1),
});

export const strokeSchema = z.object({
  id: z.string().min(1),
  points: z.array(pointSchema).min(1).max(5000),
  tool: toolSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  size: z.number().positive().max(100),
});

export const strokeEntrySchema = z.object({
  playerId: playerIdSchema,
  stroke: strokeSchema,
});

/**
 * Live chat entry from a guess.
 *
 * Correct and close entries intentionally omit the guess text so the secret
 * word is never exposed to guessers before the round summary.
 */
export const guessResultSchema = z.discriminatedUnion("outcome", [
  z.object({
    id: z.string().min(1),
    outcome: z.literal("wrong"),
    playerId: playerIdSchema,
    playerName: playerNameSchema,
    guess: z.string().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
    pointsAwarded: z.literal(0),
    createdAt: z.number().int().nonnegative(),
  }),
  z.object({
    id: z.string().min(1),
    outcome: z.literal("correct"),
    playerId: playerIdSchema,
    playerName: playerNameSchema,
    pointsAwarded: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
  }),
  z.object({
    id: z.string().min(1),
    outcome: z.literal("close"),
    playerId: playerIdSchema,
    playerName: playerNameSchema,
    /** Private hint text, e.g. "Vivek is close!". Never includes the guess. */
    message: z.string().min(1).max(200),
    pointsAwarded: z.literal(0),
    createdAt: z.number().int().nonnegative(),
  }),
]);

export const roomSnapshotSchema = z.object({
  roomCode: roomCodeSchema,
  isPrivate: z.boolean(),
  /** The recipient's own player id. */
  you: playerIdSchema,
  hostId: playerIdSchema,
  players: z.array(playerSchema),
  phase: gamePhaseSchema,
  /** 0 while in the lobby, then 1-based. */
  round: z.number().int().min(0),
  totalRounds: z.number().int().min(1),
  drawerId: playerIdSchema.nullable(),
  /** Epoch milliseconds; null in lobby / game_over. */
  phaseEndsAt: z.number().int().nonnegative().nullable(),
  /** Masked word for guessers during drawing (e.g. "_ _ _"); null otherwise. */
  wordHint: z.string().max(80).nullable(),
  /** Only populated when the recipient is the drawer during choosing/drawing. */
  drawerWord: z.string().min(1).max(40).nullable(),
  /** Only populated when the recipient is the drawer during choosing. */
  wordChoices: z
    .array(z.string().min(1).max(40))
    .length(WORD_CHOICE_COUNT)
    .nullable(),
  strokes: z.array(strokeEntrySchema),
  guessedPlayerIds: z.array(playerIdSchema),
  chat: z.array(guessResultSchema),
});

export const roundPlayerResultSchema = z.object({
  playerId: playerIdSchema,
  name: playerNameSchema,
  pointsGained: z.number().int().min(0),
  totalScore: z.number().int().min(0),
});

export const roundSummarySchema = z.object({
  round: z.number().int().min(1),
  word: z.string().min(1).max(40),
  drawerId: playerIdSchema,
  reason: z.enum(["all_guessed", "time_up"]),
  results: z.array(roundPlayerResultSchema),
});

export const finalScoreSchema = z.object({
  playerId: playerIdSchema,
  name: playerNameSchema,
  score: z.number().int().min(0),
  rank: z.number().int().min(1),
});

export const gameOverSchema = z.object({
  winnerId: playerIdSchema.nullable(),
  finalScores: z.array(finalScoreSchema),
  roundsPlayed: z.number().int().min(0),
});

export const ERROR_CODES = [
  "INVALID_PAYLOAD",
  "INVALID_NAME",
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "NOT_IN_ROOM",
  "NOT_HOST",
  "WRONG_PHASE",
  "NOT_DRAWER",
  "INVALID_WORD",
  "INVALID_STROKE",
  "GUESS_NOT_ALLOWED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);

/* -------------------------------------------------------------------------- */
/* Client -> Server actions                                                    */
/* -------------------------------------------------------------------------- */

export const roomQuickJoinActionSchema = z.object({
  type: z.literal("room:quick_join"),
  name: playerNameSchema,
});

export const roomCreateActionSchema = z.object({
  type: z.literal("room:create"),
  name: playerNameSchema,
  isPrivate: z.boolean().optional(),
});

export const roomJoinActionSchema = z.object({
  type: z.literal("room:join"),
  name: playerNameSchema,
  code: roomCodeSchema,
});

export const roomLeaveActionSchema = z.object({
  type: z.literal("room:leave"),
});

export const gameStartActionSchema = z.object({
  type: z.literal("game:start"),
});

export const wordPickActionSchema = z.object({
  type: z.literal("word:pick"),
  word: z.string().min(1).max(40),
});

export const gamePlayAgainActionSchema = z.object({
  type: z.literal("game:play_again"),
});

export const canvasStrokeActionSchema = z.object({
  type: z.literal("canvas:stroke"),
  stroke: strokeSchema,
});

export const canvasUndoActionSchema = z.object({
  type: z.literal("canvas:undo"),
});

export const canvasClearActionSchema = z.object({
  type: z.literal("canvas:clear"),
});

export const chatGuessActionSchema = z.object({
  type: z.literal("chat:guess"),
  text: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
});

export const clientActionSchema = z.discriminatedUnion("type", [
  roomQuickJoinActionSchema,
  roomCreateActionSchema,
  roomJoinActionSchema,
  roomLeaveActionSchema,
  gameStartActionSchema,
  wordPickActionSchema,
  gamePlayAgainActionSchema,
  canvasStrokeActionSchema,
  canvasUndoActionSchema,
  canvasClearActionSchema,
  chatGuessActionSchema,
]);

/* -------------------------------------------------------------------------- */
/* Server -> Client events                                                     */
/* -------------------------------------------------------------------------- */

export const roomSnapshotEventSchema = z.object({
  type: z.literal("room:snapshot"),
  snapshot: roomSnapshotSchema,
});

export const playerJoinedEventSchema = z.object({
  type: z.literal("player:joined"),
  player: playerSchema,
});

export const playerLeftEventSchema = z.object({
  type: z.literal("player:left"),
  playerId: playerIdSchema,
  reason: z.enum(["left", "disconnected"]),
});

export const phaseChangedEventSchema = z.object({
  type: z.literal("phase:changed"),
  phase: gamePhaseSchema,
  round: z.number().int().min(0),
  totalRounds: z.number().int().min(1),
  drawerId: playerIdSchema.nullable(),
  phaseEndsAt: z.number().int().nonnegative().nullable(),
  wordHint: z.string().max(80).nullable(),
});

/** Sent only to the drawer during the choosing phase. */
export const wordChoicesEventSchema = z.object({
  type: z.literal("word:choices"),
  words: z.array(z.string().min(1).max(40)).length(WORD_CHOICE_COUNT),
});

export const strokeAddedEventSchema = z.object({
  type: z.literal("stroke:added"),
  playerId: playerIdSchema,
  stroke: strokeSchema,
});

export const canvasUndoneEventSchema = z.object({
  type: z.literal("canvas:undone"),
  playerId: playerIdSchema,
  strokeId: z.string().min(1),
});

export const canvasClearedEventSchema = z.object({
  type: z.literal("canvas:cleared"),
  playerId: playerIdSchema,
});

export const chatGuessResultEventSchema = z.object({
  type: z.literal("chat:guess_result"),
  result: guessResultSchema,
});

export const roundSummaryEventSchema = z.object({
  type: z.literal("round:summary"),
  summary: roundSummarySchema,
});

export const gameOverEventSchema = z.object({
  type: z.literal("game:over"),
  result: gameOverSchema,
});

export const errorEventSchema = z.object({
  type: z.literal("error"),
  code: errorCodeSchema,
  message: z.string().min(1).max(300),
});

export const serverEventSchema = z.discriminatedUnion("type", [
  roomSnapshotEventSchema,
  playerJoinedEventSchema,
  playerLeftEventSchema,
  phaseChangedEventSchema,
  wordChoicesEventSchema,
  strokeAddedEventSchema,
  canvasUndoneEventSchema,
  canvasClearedEventSchema,
  chatGuessResultEventSchema,
  roundSummaryEventSchema,
  gameOverEventSchema,
  errorEventSchema,
]);

export type RoomCode = z.infer<typeof roomCodeSchema>;
export type PlayerId = z.infer<typeof playerIdSchema>;
export type Player = z.infer<typeof playerSchema>;
export type GamePhase = z.infer<typeof gamePhaseSchema>;
export type Tool = z.infer<typeof toolSchema>;
export type Point = z.infer<typeof pointSchema>;
export type Stroke = z.infer<typeof strokeSchema>;
export type StrokeEntry = z.infer<typeof strokeEntrySchema>;
export type GuessResult = z.infer<typeof guessResultSchema>;
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;
export type RoundPlayerResult = z.infer<typeof roundPlayerResultSchema>;
export type RoundSummary = z.infer<typeof roundSummarySchema>;
export type FinalScore = z.infer<typeof finalScoreSchema>;
export type GameOver = z.infer<typeof gameOverSchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export type ClientAction = z.infer<typeof clientActionSchema>;
export type ClientActionType = ClientAction["type"];
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ServerEventType = ServerEvent["type"];
