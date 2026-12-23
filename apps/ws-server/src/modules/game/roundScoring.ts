import type { PlayerId, RoomCode, RoundSummary } from "@doodly/shared";
import { getRedis, roomScoresKey } from "@doodly/redis";
import type { RoomPlayerSnapshot } from "./gameState.js";

/** Points awarded to each guesser who identified the secret word. */
export const GUESSER_ROUND_POINTS = 100;

/** Drawer bonus awarded per correct guesser in the round. */
export const DRAWER_BONUS_PER_GUESSER = 50;

export type RoundScoreOutcome = {
  results: RoundSummary["results"];
  drawerBonus: number;
};

export function haveAllConnectedGuessersGuessed(
  players: readonly RoomPlayerSnapshot[],
  drawerId: PlayerId,
): boolean {
  const connectedGuessers = players.filter(
    (player) => player.id !== drawerId && player.isConnected,
  );

  return (
    connectedGuessers.length > 0 &&
    connectedGuessers.every((player) => player.hasGuessed)
  );
}

export async function applyRoundScores(
  roomCode: RoomCode,
  players: readonly RoomPlayerSnapshot[],
  drawerId: PlayerId,
): Promise<RoundScoreOutcome> {
  const correctGuesserIds = new Set(
    players
      .filter(
        (player) => player.id !== drawerId && player.hasGuessed,
      )
      .map((player) => player.id),
  );
  const drawerPlayer = players.find((player) => player.id === drawerId);
  const incrementalDrawerBonus = drawerPlayer?.roundScore ?? 0;
  const drawerBonus =
    incrementalDrawerBonus > 0
      ? incrementalDrawerBonus
      : correctGuesserIds.size * DRAWER_BONUS_PER_GUESSER;
  const redis = getRedis();
  const scoresKey = roomScoresKey(roomCode);
  const results: RoundSummary["results"] = [];

  for (const player of players) {
    let pointsGained = 0;
    let alreadyAwarded = false;

    if (player.id === drawerId) {
      if (incrementalDrawerBonus > 0) {
        pointsGained = incrementalDrawerBonus;
        alreadyAwarded = true;
      } else {
        pointsGained = drawerBonus;
      }
    } else if (correctGuesserIds.has(player.id)) {
      const incrementalPoints = player.roundScore ?? 0;

      if (incrementalPoints > 0) {
        pointsGained = incrementalPoints;
        alreadyAwarded = true;
      } else {
        pointsGained = GUESSER_ROUND_POINTS;
      }
    }

    // Correct guesses are credited immediately via ZINCRBY in the chat
    // handler; a zero increment only reads the persisted total for summary.
    const rawScore = await redis.zincrby(
      scoresKey,
      alreadyAwarded ? 0 : pointsGained,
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

  return { results, drawerBonus };
}
