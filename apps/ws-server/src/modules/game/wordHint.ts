import { DRAWING_HINT_REVEAL_RATIOS } from "./gameState.js";

export function isMaskableLetter(char: string): boolean {
  return /[a-z]/i.test(char);
}

export function countMaskableLetters(word: string): number {
  let count = 0;

  for (const char of word) {
    if (isMaskableLetter(char)) {
      count += 1;
    }
  }

  return count;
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

export function getUnrevealedLetterIndexes(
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

export function buildDrawingHintSchedule(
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
