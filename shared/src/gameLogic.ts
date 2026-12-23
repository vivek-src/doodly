/** Maximum length of a chat message / guess, measured after trimming. */
export const MAX_CHAT_MESSAGE_LENGTH = 120;

/** Highest points a guesser can earn for guessing immediately. */
export const MAX_GUESS_POINTS = 100;

/** Minimum positive points awarded for a correct guess near time-up. */
export const MIN_GUESS_POINTS = 10;

/** Default drawing round length used when timing metadata is unavailable. */
export const DEFAULT_GUESS_DURATION_MS = 60_000;

/**
 * Normalize a guess / secret word for server-side comparison.
 *
 * Case is folded, surrounding whitespace is removed, and internal runs of
 * whitespace collapse to one space so "  Ice   Cream " matches "ice cream".
 */
export function normalizeGuessText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Alias kept for callers that prefer the shorter name. */
export const normalizeGuess = normalizeGuessText;

export function isExactGuess(guess: string, secretWord: string): boolean {
  const normalizedGuess = normalizeGuessText(guess);
  const normalizedSecret = normalizeGuessText(secretWord);

  return normalizedGuess.length > 0 && normalizedGuess === normalizedSecret;
}

/** Alias kept for callers that prefer the correctness-oriented name. */
export const isCorrectGuess = isExactGuess;

/**
 * Whether a message contains the secret word as a whole normalized string.
 * Used to stop the drawer (or a near miss) from leaking the answer publicly.
 */
export function containsSecretWord(text: string, secretWord: string): boolean {
  const normalizedText = normalizeGuessText(text);
  const normalizedSecret = normalizeGuessText(secretWord);

  if (!normalizedText || !normalizedSecret) {
    return false;
  }

  return normalizedText.includes(normalizedSecret);
}

/**
 * Compute the Levenshtein edit distance between two strings using a compact
 * two-row dynamic-programming table.
 */
export function levenshteinDistance(left: string, right: string): number {
  if (left === right) {
    return 0;
  }

  if (left.length === 0) {
    return right.length;
  }

  if (right.length === 0) {
    return left.length;
  }

  // Iterate over the shorter string to minimize row / column allocations.
  let shorter = left;
  let longer = right;

  if (shorter.length > longer.length) {
    shorter = right;
    longer = left;
  }

  let previous = Array.from({ length: shorter.length + 1 }, (_, i) => i);

  for (let i = 1; i <= longer.length; i += 1) {
    const current = [i];

    for (let j = 1; j <= shorter.length; j += 1) {
      const substitutionCost = longer[i - 1] === shorter[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (current[j - 1] ?? 0) + 1,
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + substitutionCost,
      );
    }

    previous = current;
  }

  return previous[shorter.length] ?? longer.length;
}

/** Alias matching the common name for the same edit-distance helper. */
export const editDistance = levenshteinDistance;

/**
 * Maximum edit distance still considered "close" for a secret of the given
 * length. Short words tolerate one edit; longer words tolerate two.
 */
export function getCloseGuessMaxDistance(secretWord: string): number {
  const length = normalizeGuessText(secretWord).length;
  return length >= 5 ? 2 : 1;
}

/**
 * Decide whether a miss is close enough to earn a private "is close!" hint.
 * Exact matches are handled separately and are never classified as close.
 */
export function isCloseGuess(
  guess: string,
  secretWord: string,
  maxDistance?: number,
): boolean {
  const normalizedGuess = normalizeGuessText(guess);
  const normalizedSecret = normalizeGuessText(secretWord);

  if (
    !normalizedGuess ||
    !normalizedSecret ||
    normalizedGuess === normalizedSecret
  ) {
    return false;
  }

  const limit = maxDistance ?? getCloseGuessMaxDistance(normalizedSecret);
  return levenshteinDistance(normalizedGuess, normalizedSecret) <= limit;
}

export type GuessPointsInput = {
  /** Server timestamp of the correct guess. */
  now: number;
  /** Drawing deadline from room metadata. */
  endsAt: number | null;
  /** Full drawing duration; defaults to ~60s when omitted. */
  durationMs?: number;
};

/**
 * Award more points for earlier correct guesses.
 *
 * Points scale with the fraction of the drawing window remaining (100 at the
 * very start, down to a small positive floor at time-up).
 */
export function calculateTimeBasedGuessPoints(input: GuessPointsInput): number {
  const durationMs =
    input.durationMs !== undefined &&
    Number.isFinite(input.durationMs) &&
    input.durationMs > 0
      ? input.durationMs
      : DEFAULT_GUESS_DURATION_MS;
  const endsAt =
    input.endsAt !== null && Number.isFinite(input.endsAt)
      ? input.endsAt
      : input.now + durationMs;
  const remainingMs = Math.max(0, endsAt - input.now);
  const remainingRatio = Math.min(1, remainingMs / durationMs);
  const points = Math.round(MAX_GUESS_POINTS * remainingRatio);

  return Math.min(
    MAX_GUESS_POINTS,
    Math.max(MIN_GUESS_POINTS, points),
  );
}

/** Alias kept for callers that prefer the shorter name. */
export const calculateGuessPoints = calculateTimeBasedGuessPoints;
