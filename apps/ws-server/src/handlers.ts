import { randomUUID } from "node:crypto";
import type {
  ClientAction,
  ErrorCode,
  PlayerId,
  RoomCode,
  ServerEvent,
} from "@doodly/shared";
import { ROOM_EMPTY_TTL_SEC } from "@doodly/redis";
import { WebSocket } from "ws";
import { handleCanvasAction } from "./modules/canvas/canvasHandler.js";
import { handleChatAction } from "./modules/chat/chatHandler.js";
import {
  handleGameStart,
  handlePlayAgain,
  handlePlayerLeft,
  handleRoomTimerDue,
  handleWordPick,
  syncLobby,
} from "./modules/game/gameEngine.js";
import type { TimerCoordinatorRoomContext } from "./modules/game/timerLease.js";
import {
  cleanupEmptyRoom,
  createRoom,
  joinRoomByCode,
  leaveRoom,
  markPlayerDisconnected,
  quickJoinRoom,
  removeDisconnectedPlayer,
} from "./modules/rooms/roomManager.js";
import { sendRoomSnapshots } from "./modules/rooms/roomSnapshot.js";
import {
  publishBroadcast,
  syncRoomSubscriptions,
} from "./modules/rooms/roomSync.js";
import {
  bindSocketToRoom,
  detachSocketFromRoom,
  getSocket,
} from "./ws/registry.js";
import type { WsClient } from "./ws/server.js";

type SocketSession = {
  playerId: PlayerId;
  roomCode: RoomCode;
};

const sessionsBySocketId = new Map<string, SocketSession>();

const emptyRoomCleanupTimers = new Map<
  RoomCode,
  ReturnType<typeof setTimeout>
>();

const disconnectedPlayerCleanupTimers = new Map<
  string,
  ReturnType<typeof setTimeout>
>();

/** How long a disconnected seat is kept before being removed from Redis. */
const DISCONNECTED_PLAYER_GRACE_MS = 30_000;

function logError(message: string, error: unknown): void {
  console.error(`[handlers] ${message}`, error);
}

function sendError(client: WsClient, code: ErrorCode, message: string): void {
  client.send({ type: "error", code, message });
}

function requireSession(client: WsClient): SocketSession | null {
  const session = sessionsBySocketId.get(client.id);

  if (!session) {
    sendError(client, "NOT_IN_ROOM", "Join a room first.");
    return null;
  }

  return session;
}

function scheduleEmptyRoomCleanup(roomCode: RoomCode): void {
  if (emptyRoomCleanupTimers.has(roomCode)) {
    return;
  }

  const timer = setTimeout(() => {
    emptyRoomCleanupTimers.delete(roomCode);
    void cleanupEmptyRoom(roomCode).catch((error) => {
      logError(`Failed to clean up empty room ${roomCode}`, error);
    });
  }, (ROOM_EMPTY_TTL_SEC + 5) * 1000);

  timer.unref?.();
  emptyRoomCleanupTimers.set(roomCode, timer);
}

function cancelEmptyRoomCleanup(roomCode: RoomCode): void {
  const timer = emptyRoomCleanupTimers.get(roomCode);

  if (!timer) {
    return;
  }

  clearTimeout(timer);
  emptyRoomCleanupTimers.delete(roomCode);
}

function disconnectedCleanupKey(
  roomCode: RoomCode,
  playerId: PlayerId,
): string {
  return `${roomCode}:${playerId}`;
}

function cancelDisconnectedPlayerCleanup(
  roomCode: RoomCode,
  playerId: PlayerId,
): void {
  const key = disconnectedCleanupKey(roomCode, playerId);
  const timer = disconnectedPlayerCleanupTimers.get(key);

  if (!timer) {
    return;
  }

  clearTimeout(timer);
  disconnectedPlayerCleanupTimers.delete(key);
}

async function purgeDisconnectedPlayer(
  roomCode: RoomCode,
  playerId: PlayerId,
): Promise<void> {
  const result = await removeDisconnectedPlayer({ roomCode, playerId });

  if (!result.ok || !result.removed) {
    return;
  }

  await safeBroadcast(roomCode, {
    type: "player:left",
    playerId,
    reason: "disconnected",
  });

  if (result.roomEmpty) {
    scheduleEmptyRoomCleanup(roomCode);
    return;
  }

  try {
    await handlePlayerLeft({ roomCode });
    await syncLobby({ roomCode });
  } catch (error) {
    logError(
      `Failed to update room ${roomCode} after purging disconnected player ${playerId}`,
      error,
    );
  }

  await safeSnapshots(roomCode);
}

function scheduleDisconnectedPlayerCleanup(
  roomCode: RoomCode,
  playerId: PlayerId,
): void {
  const key = disconnectedCleanupKey(roomCode, playerId);

  if (disconnectedPlayerCleanupTimers.has(key)) {
    return;
  }

  const timer = setTimeout(() => {
    disconnectedPlayerCleanupTimers.delete(key);
    void purgeDisconnectedPlayer(roomCode, playerId).catch((error) => {
      logError(
        `Failed to purge disconnected player ${playerId} from room ${roomCode}`,
        error,
      );
    });
  }, DISCONNECTED_PLAYER_GRACE_MS);

  timer.unref?.();
  disconnectedPlayerCleanupTimers.set(key, timer);
}

async function safeSnapshots(roomCode: RoomCode): Promise<void> {
  try {
    await sendRoomSnapshots(roomCode);
  } catch (error) {
    logError(`Failed to send room snapshots for ${roomCode}`, error);
  }
}

async function safeBroadcast(
  roomCode: RoomCode,
  event: ServerEvent,
  options: { excludePlayerId?: PlayerId } = {},
): Promise<void> {
  try {
    await publishBroadcast(roomCode, event, options);
  } catch (error) {
    logError(`Failed to broadcast ${event.type} for room ${roomCode}`, error);
  }
}

async function leaveSession(clientId: string): Promise<boolean> {
  const session = sessionsBySocketId.get(clientId);

  if (!session) {
    return false;
  }

  cancelDisconnectedPlayerCleanup(session.roomCode, session.playerId);
  sessionsBySocketId.delete(clientId);
  detachSocketFromRoom(clientId);
  syncRoomSubscriptions();

  let result;

  try {
    result = await leaveRoom({
      roomCode: session.roomCode,
      playerId: session.playerId,
    });
  } catch (error) {
    logError(
      `Failed to leave room ${session.roomCode} for player ${session.playerId}`,
      error,
    );
    return true;
  }

  if (!result.ok) {
    return true;
  }

  if (result.removed) {
    await safeBroadcast(session.roomCode, {
      type: "player:left",
      playerId: session.playerId,
      reason: "left",
    });
  }

  if (result.roomEmpty) {
    scheduleEmptyRoomCleanup(session.roomCode);
    return true;
  }

  try {
    await handlePlayerLeft({ roomCode: session.roomCode });
    await syncLobby({ roomCode: session.roomCode });
  } catch (error) {
    logError(`Failed to update room ${session.roomCode} after leave`, error);
  }

  await safeSnapshots(session.roomCode);
  return true;
}

type RoomAdmissionAction = Extract<
  ClientAction,
  { type: "room:quick_join" | "room:create" | "room:join" }
>;

function joinFailureMessage(code: "ROOM_NOT_FOUND" | "ROOM_FULL" | "WRONG_PHASE"): string {
  switch (code) {
    case "ROOM_FULL":
      return "That room is full.";
    case "WRONG_PHASE":
      return "That room is no longer accepting players.";
    case "ROOM_NOT_FOUND":
      return "Room not found.";
  }
}

async function handleRoomAdmission(
  action: RoomAdmissionAction,
  client: WsClient,
): Promise<void> {
  await leaveSession(client.id);

  const playerId = randomUUID() as PlayerId;
  let roomCode: RoomCode;
  let isHost = false;
  let playerName = action.name;

  if (action.type === "room:create") {
    const result = await createRoom({
      playerId,
      name: action.name,
      visibility: action.isPrivate ? "private" : "public",
    });
    roomCode = result.roomCode;
    isHost = result.isHost;
    playerName = result.player.name;
  } else if (action.type === "room:quick_join") {
    const result = await quickJoinRoom({ playerId, name: action.name });
    roomCode = result.roomCode;
    isHost = result.isHost;
    playerName = result.player.name;
  } else {
    const result = await joinRoomByCode({
      roomCode: action.code,
      playerId,
      name: action.name,
    });

    if (!result.ok) {
      sendError(client, result.code, joinFailureMessage(result.code));
      return;
    }

    roomCode = result.roomCode;
    isHost = result.isHost;
    playerName = result.player.name;
  }

  cancelEmptyRoomCleanup(roomCode);

  const previousSocketId = bindSocketToRoom(client.id, playerId, roomCode);

  if (previousSocketId) {
    sessionsBySocketId.delete(previousSocketId);
    const previousEntry = getSocket(previousSocketId);

    if (previousEntry) {
      try {
        if (previousEntry.ws.readyState === WebSocket.OPEN) {
          previousEntry.ws.close(4000, "Replaced by another connection");
        } else {
          previousEntry.ws.terminate();
        }
      } catch {
        previousEntry.ws.terminate();
      }
    }
  }

  sessionsBySocketId.set(client.id, { playerId, roomCode });
  syncRoomSubscriptions();

  await safeBroadcast(
    roomCode,
    {
      type: "player:joined",
      player: {
        id: playerId,
        name: playerName,
        score: 0,
        isHost,
        isConnected: true,
      },
    },
    { excludePlayerId: playerId },
  );

  try {
    await syncLobby({ roomCode });
  } catch (error) {
    logError(`Failed to sync lobby for room ${roomCode}`, error);
  }

  await safeSnapshots(roomCode);
}

async function handleGameAction(
  action: Extract<ClientAction, { type: "game:start" | "game:play_again" | "word:pick" }>,
  client: WsClient,
): Promise<void> {
  const session = requireSession(client);

  if (!session) {
    return;
  }

  let result;

  if (action.type === "game:start") {
    result = await handleGameStart({
      roomCode: session.roomCode,
      senderId: session.playerId,
    });
  } else if (action.type === "game:play_again") {
    result = await handlePlayAgain({
      roomCode: session.roomCode,
      senderId: session.playerId,
    });
  } else {
    result = await handleWordPick({
      roomCode: session.roomCode,
      senderId: session.playerId,
      word: action.word,
    });
  }

  if (!result.ok) {
    sendError(client, result.code, result.message);
    return;
  }

  await safeSnapshots(session.roomCode);
}

async function handleRoomAdmissionAction(
  action: RoomAdmissionAction,
  client: WsClient,
): Promise<void> {
  try {
    await handleRoomAdmission(action, client);
  } catch (error) {
    logError(`Room admission failed for action ${action.type}`, error);
    sendError(client, "INTERNAL_ERROR", "Could not join a room. Please try again.");
  }
}

export async function handleClientAction(
  action: ClientAction,
  client: WsClient,
): Promise<void> {
  switch (action.type) {
    case "room:quick_join":
    case "room:create":
    case "room:join":
      await handleRoomAdmissionAction(action, client);
      return;

    case "room:leave":
      await leaveSession(client.id);
      return;

    case "game:start":
    case "word:pick":
    case "game:play_again":
      await handleGameAction(action, client);
      return;

    case "canvas:stroke":
    case "canvas:undo":
    case "canvas:clear": {
      const session = requireSession(client);

      if (!session) {
        return;
      }

      const result = await handleCanvasAction({
        roomCode: session.roomCode,
        senderId: session.playerId,
        action,
      });

      if (!result.ok) {
        sendError(client, result.code, result.message);
      }

      return;
    }

    case "chat:guess": {
      const session = requireSession(client);

      if (!session) {
        return;
      }

      const result = await handleChatAction({
        roomCode: session.roomCode,
        senderId: session.playerId,
        action,
      });

      if (!result.ok) {
        sendError(client, result.code, result.message);
      }

      return;
    }
  }
}

export async function handleClientDisconnect(
  client: WsClient,
): Promise<void> {
  const session = sessionsBySocketId.get(client.id);

  if (!session) {
    syncRoomSubscriptions();
    return;
  }

  sessionsBySocketId.delete(client.id);
  syncRoomSubscriptions();

  let result;

  try {
    result = await markPlayerDisconnected({
      roomCode: session.roomCode,
      playerId: session.playerId,
    });
  } catch (error) {
    logError(
      `Failed to mark player ${session.playerId} disconnected in room ${session.roomCode}`,
      error,
    );
    return;
  }

  if (!result.ok) {
    return;
  }

  if (result.roomEmpty) {
    scheduleEmptyRoomCleanup(session.roomCode);
    return;
  }

  scheduleDisconnectedPlayerCleanup(session.roomCode, session.playerId);
  await safeBroadcast(session.roomCode, {
    type: "player:left",
    playerId: session.playerId,
    reason: "disconnected",
  });

  try {
    await handlePlayerLeft({ roomCode: session.roomCode });
    await syncLobby({ roomCode: session.roomCode });
  } catch (error) {
    logError(
      `Failed to update room ${session.roomCode} after disconnect`,
      error,
    );
  }

  await safeSnapshots(session.roomCode);
}

export async function handleRoomTimer(
  context: TimerCoordinatorRoomContext,
): Promise<void> {
  const result = await handleRoomTimerDue(context);

  if (!result.ok) {
    if (result.code !== "ROOM_NOT_FOUND") {
      logError(
        `Timer transition failed for room ${context.roomCode}: ${result.code}`,
        result.message,
      );
    }
    return;
  }

  if (result.action === "noop") {
    return;
  }

  await safeSnapshots(context.roomCode);
}
