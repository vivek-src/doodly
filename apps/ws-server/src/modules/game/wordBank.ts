import { randomInt } from "node:crypto";
import { ALL_WORDS, WORD_CHOICE_COUNT } from "@doodly/shared";
import {
  getRedis,
  normalizeRoomCode,
  ROOM_IDLE_TTL_SEC,
  roomUsedWordsKey,
} from "@doodly/redis";

export type DifficultyTier = "easy" | "medium" | "hard";

function normalizedLength(word: string): number {
  return word.replace(/[^a-z]/g, "").length;
}

/**
 * Static word bank loaded once at module evaluation, grouped by difficulty.
 * No database or Redis read is needed when starting a turn.
 */
export const WORD_TIERS: Readonly<Record<DifficultyTier, readonly string[]>> =
  Object.freeze({
    easy: Object.freeze(
      ALL_WORDS.filter((word) => normalizedLength(word) <= 4),
    ),
    medium: Object.freeze(
      ALL_WORDS.filter((word) => {
        const length = normalizedLength(word);
        return length > 4 && length <= 7;
      }),
    ),
    hard: Object.freeze(
      ALL_WORDS.filter((word) => normalizedLength(word) > 7),
    ),
  });

const ALL_TIER_WORDS: readonly string[] = Object.freeze([
  ...WORD_TIERS.easy,
  ...WORD_TIERS.medium,
  ...WORD_TIERS.hard,
]);

export type PickWordChoicesInput = {
  roomCode: string;
  /** Optional tier; defaults to the full word bank. */
  difficulty?: DifficultyTier;
  /** Number of choices to return; defaults to WORD_CHOICE_COUNT (3). */
  count?: number;
};

export type MarkWordUsedInput = {
  roomCode: string;
  word: string;
};

/** Return the in-memory word pool for a difficulty tier, or all words. */
export function getWordPool(difficulty?: DifficultyTier): readonly string[] {
  return difficulty ? WORD_TIERS[difficulty] : ALL_TIER_WORDS;
}

function sampleWithoutReplacement(
  pool: readonly string[],
  count: number,
): string[] {
  if (pool.length < count) {
    throw new Error(`Word pool has fewer than ${count} words.`);
  }

  const shuffled = [...pool];

  // Partial Fisher-Yates: only the first `count` slots need to be randomized.
  for (let i = 0; i < count; i += 1) {
    const swapIndex = i + randomInt(shuffled.length - i);
    const current = shuffled[i];
    shuffled[i] = shuffled[swapIndex];
    shuffled[swapIndex] = current;
  }

  return shuffled.slice(0, count);
}

/**
 * Pick fresh word choices for the drawer from the in-memory bank, excluding
 * words already recorded in `room:{CODE}:usedWords`.
 *
 * If fewer than `count` unused words remain, the room's used-words set is
 * cleared and sampling starts over from the full pool.
 */
export async function pickWordChoices(
  input: PickWordChoicesInput,
): Promise<string[]> {
  const roomCode = normalizeRoomCode(input.roomCode);
  const count = input.count ?? WORD_CHOICE_COUNT;

  if (!Number.isInteger(count) || count <= 0) {
    throw new Error("Word choice count must be a positive integer.");
  }

  const pool = getWordPool(input.difficulty);

  if (pool.length < count) {
    throw new Error(`Word pool has fewer than ${count} words.`);
  }

  const redis = getRedis();
  const usedWordsKey = roomUsedWordsKey(roomCode);
  const usedWords = new Set(await redis.smembers(usedWordsKey));

  let unused: readonly string[] = pool.filter((word) => !usedWords.has(word));

  if (unused.length < count) {
    await redis.del(usedWordsKey);
    unused = pool;
  }

  return sampleWithoutReplacement(unused, count);
}

/**
 * Record the drawer's chosen word in the room's used-words set so it will not
 * be offered again during the same match.
 */
export async function markWordUsed(input: MarkWordUsedInput): Promise<void> {
  const roomCode = normalizeRoomCode(input.roomCode);
  const word = input.word.trim().toLowerCase();

  if (!word) {
    throw new Error("Word cannot be empty.");
  }

  const redis = getRedis();
  const usedWordsKey = roomUsedWordsKey(roomCode);

  await redis.sadd(usedWordsKey, word);
  await redis.expire(usedWordsKey, ROOM_IDLE_TTL_SEC);
}
