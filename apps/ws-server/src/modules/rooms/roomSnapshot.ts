import {
  WORD_CHOICE_COUNT,
  guessResultSchema,
  strokeEntrySchema,
  type GamePhase,
  type GuessResult,
  type Player,
  type PlayerId,
  type RoomCode,
  type RoomSnapshot,
  type StrokeEntry,
} from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  roomChatKey,
  roomMetaKey,
  roomPlayersKey,
  roomScoresKey,
  roomStrokesKey,
} from "@doodly/redis";
import { buildWordHint } from "../game/wordHint.js";
import { sendEventToPlayer } from "./roomSync.js";

const GAME_PHASES: readonly GamePhase[] = [
  "lobby",
  "choosing",
  "drawing",
  "round_summary",
  "game_over",
];

type SnapshotBasePlayer = Player & { hasGuessed: boolean };

export type RoomSnapshotBase = {
  roomCode: RoomCode;
  isPrivate: boolean;
  hostId: PlayerId;
  players: SnapshotBasePlayer[];
  phase: GamePhase;
  round: number;
  totalRounds: number;
  drawerId: PlayerId | null;
  endsAt: number | null;
  secretWord: string;
  wordChoices: string[];
  revealedIndexes: number[];
  strokes: StrokeEntry[];
  chat: GuessResult[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  const record: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      record[key] = entry;
    } else if (entry !== null && entry !== undefined) {
      record[key] = String(entry);
    }
  }

  return record;
}

function parsePhase(raw: string | undefined): GamePhase {
  return raw && GAME_PHASES.includes(raw as GamePhase)
    ? (raw as GamePhase)
    : "lobby";
}

function parseOptionalTimestamp(raw: string | undefined): number | null {
  if (!raw || raw === "null") {
    return null;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

function parseInteger(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function parsePlayerId(raw: string | undefined): PlayerId | null {
  return raw && raw.length > 0 ? (raw as PlayerId) : null;
}

function parseStringList(raw: string | undefined): string[] {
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

function parseNumberList(raw: string | undefined): number[] {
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

function parseScores(raw: string[]): Map<PlayerId, number> {
  const scores = new Map<PlayerId, number>();

  for (let index = 0; index + 1 < raw.length; index += 2) {
    const playerId = raw[index];
    const score = Number(raw[index + 1]);

    if (playerId && Number.isFinite(score)) {
      scores.set(playerId as PlayerId, Math.max(0, Math.trunc(score)));
    }
  }

  return scores;
}

function parsePlayers(
  rawPlayers: Record<string, string>,
  scores: Map<PlayerId, number>,
): SnapshotBasePlayer[] {
  const players: SnapshotBasePlayer[] = [];

  for (const raw of Object.values(rawPlayers)) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    if (!isRecord(parsed)) {
      continue;
    }

    const id = typeof parsed.id === "string" ? parsed.id : "";
    const name = typeof parsed.name === "string" ? parsed.name : id;

    if (!id || !name) {
      continue;
    }

    players.push({
      id: id as PlayerId,
      name,
      score: scores.get(id as PlayerId) ?? 0,
      isHost: parsed.isHost === true,
      isConnected: parsed.isConnected !== false,
      hasGuessed: parsed.hasGuessed === true,
    });
  }

  return players.sort((a, b) => b.score - a.score);
}

function parseStrokes(rawStrokes: string[]): StrokeEntry[] {
  const strokes: StrokeEntry[] = [];

  for (const raw of rawStrokes) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    const result = strokeEntrySchema.safeParse(parsed);

    if (result.success) {
      strokes.push(result.data);
    }
  }

  return strokes;
}

function parseChat(rawChat: string[]): GuessResult[] {
  const chat: GuessResult[] = [];

  for (const raw of rawChat) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    const result = guessResultSchema.safeParse(parsed);

    if (result.success) {
      chat.push(result.data);
    }
  }

  return chat;
}

export async function readRoomSnapshotBase(
  rawRoomCode: string,
): Promise<RoomSnapshotBase | null> {
  const roomCode = normalizeRoomCode(rawRoomCode) as RoomCode;
  const redis = getRedis();
  const [metaRaw, playersRaw, scoresRaw, strokesRaw, chatRaw] =
    await Promise.all([
      redis.hgetall(roomMetaKey(roomCode)),
      redis.hgetall(roomPlayersKey(roomCode)),
      redis.zrevrange(roomScoresKey(roomCode), 0, -1, "WITHSCORES"),
      redis.lrange(roomStrokesKey(roomCode), 0, -1),
      redis.lrange(roomChatKey(roomCode), 0, -1),
    ]);
  const meta = toStringRecord(metaRaw);
  const rawPlayers = toStringRecord(playersRaw);

  if (Object.keys(meta).length === 0) {
    return null;
  }

  const scores = parseScores(scoresRaw);
  const players = parsePlayers(rawPlayers, scores);
  const hostIdRaw = parsePlayerId(meta.hostId);
  const hostId =
    hostIdRaw ?? players.find((player) => player.isHost)?.id ?? players[0]?.id;

  if (!hostId) {
    return null;
  }

  const totalRounds = Math.max(1, parseInteger(meta.totalRounds, 3));

  return {
    roomCode,
    isPrivate: meta.visibility === "private",
    hostId,
    players,
    phase: parsePhase(meta.phase),
    round: Math.max(0, parseInteger(meta.round, 0)),
    totalRounds,
    drawerId: parsePlayerId(meta.drawerId),
    endsAt: parseOptionalTimestamp(meta.endsAt),
    secretWord: meta.secretWord ?? "",
    wordChoices: parseStringList(meta.wordChoices),
    revealedIndexes: parseNumberList(meta.revealedIndexes),
    strokes: parseStrokes(strokesRaw),
    chat: parseChat(chatRaw),
  };
}

export function materializeRoomSnapshot(
  base: RoomSnapshotBase,
  recipientId: PlayerId,
): RoomSnapshot {
  const isDrawer = base.drawerId === recipientId;
  const isChoosing = base.phase === "choosing";
  const isDrawing = base.phase === "drawing";
  const visiblePlayers = base.players.filter(
    (player) => player.isConnected || player.id === recipientId,
  );
  const guesses = visiblePlayers.filter((player) => player.hasGuessed);
  const wordHint =
    isDrawing && !isDrawer && base.secretWord
      ? buildWordHint(base.secretWord, base.revealedIndexes)
      : null;
  const drawerWord =
    isDrawing && isDrawer && base.secretWord ? base.secretWord : null;
  const wordChoices =
    isChoosing &&
    isDrawer &&
    base.wordChoices.length === WORD_CHOICE_COUNT
      ? base.wordChoices
      : null;

  return {
    roomCode: base.roomCode,
    isPrivate: base.isPrivate,
    you: recipientId,
    hostId: base.hostId,
    players: visiblePlayers.map(
      ({ hasGuessed: _hasGuessed, ...player }) => player,
    ),
    phase: base.phase,
    round: base.round,
    totalRounds: base.totalRounds,
    drawerId: base.drawerId,
    phaseEndsAt: base.endsAt,
    wordHint,
    drawerWord,
    wordChoices,
    strokes: base.strokes,
    guessedPlayerIds: guesses.map((player) => player.id),
    chat: base.chat,
  };
}

export async function buildRoomSnapshot(
  rawRoomCode: string,
  recipientId: PlayerId,
): Promise<RoomSnapshot | null> {
  const base = await readRoomSnapshotBase(rawRoomCode);
  return base ? materializeRoomSnapshot(base, recipientId) : null;
}

/** Push a fresh personalized room:snapshot to every connected player. */
export async function sendRoomSnapshots(rawRoomCode: string): Promise<void> {
  const base = await readRoomSnapshotBase(rawRoomCode);

  if (!base) {
    return;
  }

  for (const player of base.players) {
    if (!player.isConnected) {
      continue;
    }

    const snapshot = materializeRoomSnapshot(base, player.id);
    await sendEventToPlayer(base.roomCode, player.id, {
      type: "room:snapshot",
      snapshot,
    });
  }
}
