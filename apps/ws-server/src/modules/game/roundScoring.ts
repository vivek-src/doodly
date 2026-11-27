import type { PlayerId, RoomCode, RoundSummary } from "@doodly/shared";
import { getRedis, roomScoresKey } from "@doodly/redis";
import type { RoomPlayerSnapshot } from "./gameState";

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
  const drawerBonus = correctGuesserIds.size * DRAWER_BONUS_PER_GUESSER;
  const redis = getRedis();
  const scoresKey = roomScoresKey(roomCode);
  const results: RoundSummary["results"] = [];

  for (const player of players) {
    let pointsGained = 0;

    if (player.id === drawerId) {
      pointsGained = drawerBonus;
    } else if (correctGuesserIds.has(player.id)) {
      pointsGained = GUESSER_ROUND_POINTS;
    }

    const rawScore = await redis.zincrby(scoresKey, pointsGained, player.id);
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
