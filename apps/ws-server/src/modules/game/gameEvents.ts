import type {
  GameOver,
  PlayerId,
  RoomCode,
  RoundSummary,
  ServerEvent,
} from "@doodly/shared";
import { publishRoomEvent } from "@doodly/redis";
import { getSocketByPlayer } from "../../ws/registry.js";
import { sendEvent } from "../../ws/send.js";

type TargetedRoomEnvelope = {
  type: "targeted";
  event: ServerEvent;
  targetPlayerId: PlayerId;
};

type BroadcastRoomEnvelope = {
  type: "broadcast";
  event: ServerEvent;
};

export async function deliverWordChoices(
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

export async function publishPhaseChanged(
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

export async function publishRoundSummary(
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

export async function publishGameOver(
  roomCode: RoomCode,
  result: GameOver,
): Promise<void> {
  const event: Extract<ServerEvent, { type: "game:over" }> = {
    type: "game:over",
    result,
  };
  const envelope: BroadcastRoomEnvelope = { type: "broadcast", event };

  try {
    await publishRoomEvent(roomCode, envelope);
  } catch (error) {
    console.error(
      `[game] Failed to publish game over for room ${roomCode}`,
      error,
    );
  }
}
