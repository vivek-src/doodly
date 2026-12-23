import type { PlayerId, RoomCode } from "@doodly/shared";
import { normalizeRoomCode } from "@doodly/redis/keys";
import type { WebSocket } from "ws";

export type SocketEntry = {
  ws: WebSocket;
  playerId: PlayerId | null;
  roomCode: RoomCode | null;
  isAlive: boolean;
  connectedAt: number;
};

/** Live socket handles keyed by socket id. */
export const socketsById = new Map<string, SocketEntry>();

/** Room code -> socket ids currently attached to that room. */
export const socketsByRoom = new Map<RoomCode, Set<string>>();

/** Player id -> active socket id, used to replace duplicate tabs. */
export const socketIdByPlayer = new Map<PlayerId, string>();

const EMPTY_SOCKET_IDS: ReadonlySet<string> = new Set();

function removeFromRoomIndex(roomCode: RoomCode, socketId: string): void {
  const roomSockets = socketsByRoom.get(roomCode);

  if (!roomSockets) {
    return;
  }

  roomSockets.delete(socketId);

  if (roomSockets.size === 0) {
    socketsByRoom.delete(roomCode);
  }
}

export function registerSocket(
  socketId: string,
  ws: WebSocket,
): SocketEntry {
  if (socketsById.has(socketId)) {
    removeSocket(socketId);
  }

  const entry: SocketEntry = {
    ws,
    playerId: null,
    roomCode: null,
    isAlive: true,
    connectedAt: Date.now(),
  };

  socketsById.set(socketId, entry);
  return entry;
}

export function getSocket(socketId: string): SocketEntry | undefined {
  return socketsById.get(socketId);
}

export function getSocketByPlayer(
  playerId: PlayerId,
): SocketEntry | undefined {
  const socketId = socketIdByPlayer.get(playerId);
  return socketId ? socketsById.get(socketId) : undefined;
}

export function getRoomSocketIds(roomCode: RoomCode): ReadonlySet<string> {
  return socketsByRoom.get(normalizeRoomCode(roomCode)) ?? EMPTY_SOCKET_IDS;
}

export function setSocketAlive(socketId: string, isAlive: boolean): void {
  const entry = socketsById.get(socketId);

  if (entry) {
    entry.isAlive = isAlive;
  }
}

/**
 * Attach a socket to a player and room.
 *
 * Returns the previous socket id if another tab was already bound to this
 * player, so the caller can close/replace it.
 */
export function bindSocketToRoom(
  socketId: string,
  playerId: PlayerId,
  roomCode: RoomCode,
): string | undefined {
  const entry = socketsById.get(socketId);

  if (!entry) {
    throw new Error(`Socket ${socketId} is not registered.`);
  }

  const normalizedRoomCode = normalizeRoomCode(roomCode) as RoomCode;

  if (entry.roomCode && entry.roomCode !== normalizedRoomCode) {
    removeFromRoomIndex(entry.roomCode, socketId);
  }

  if (
    entry.playerId &&
    entry.playerId !== playerId &&
    socketIdByPlayer.get(entry.playerId) === socketId
  ) {
    socketIdByPlayer.delete(entry.playerId);
  }

  const previousSocketId = socketIdByPlayer.get(playerId);
  socketIdByPlayer.set(playerId, socketId);

  entry.playerId = playerId;
  entry.roomCode = normalizedRoomCode;

  let roomSockets = socketsByRoom.get(normalizedRoomCode);

  if (!roomSockets) {
    roomSockets = new Set<string>();
    socketsByRoom.set(normalizedRoomCode, roomSockets);
  }

  roomSockets.add(socketId);

  return previousSocketId && previousSocketId !== socketId
    ? previousSocketId
    : undefined;
}

/** Remove a socket from its room/player indexes while keeping it connected. */
export function detachSocketFromRoom(socketId: string): void {
  const entry = socketsById.get(socketId);

  if (!entry) {
    return;
  }

  if (entry.roomCode) {
    removeFromRoomIndex(entry.roomCode, socketId);
  }

  if (
    entry.playerId &&
    socketIdByPlayer.get(entry.playerId) === socketId
  ) {
    socketIdByPlayer.delete(entry.playerId);
  }

  entry.playerId = null;
  entry.roomCode = null;
}

/** Remove a disconnected socket from every live index. */
export function removeSocket(socketId: string): SocketEntry | undefined {
  const entry = socketsById.get(socketId);

  if (!entry) {
    return undefined;
  }

  detachSocketFromRoom(socketId);
  socketsById.delete(socketId);
  return entry;
}
