import {
  serverEventSchema,
  type PlayerId,
  type RoomCode,
  type ServerEvent,
} from "@doodly/shared";
import {
  normalizeRoomCode,
  publishRoomEvent,
  subscribeToRoom,
} from "@doodly/redis";
import {
  getRoomSocketIds,
  getSocket,
  getSocketByPlayer,
  socketsByRoom,
} from "../../ws/registry.js";
import { sendEvent } from "../../ws/send.js";

/**
 * Internal Pub/Sub envelopes used by every room publisher.
 *
 * - broadcast: deliver to every local socket in the room (optionally excluding
 *   one player, e.g. the drawer/sender).
 * - targeted: deliver only to the socket bound to `targetPlayerId`.
 * - filtered: deliver only to the listed audience (e.g. drawer + guessers).
 */
export type RoomBroadcastEnvelope = {
  type: "broadcast";
  event: ServerEvent;
  excludePlayerId?: PlayerId;
};

export type RoomTargetedEnvelope = {
  type: "targeted";
  event: ServerEvent;
  targetPlayerId: PlayerId;
};

export type RoomFilteredEnvelope = {
  type: "filtered";
  event: ServerEvent;
  audiencePlayerIds: PlayerId[];
};

export type RoomEnvelope =
  | RoomBroadcastEnvelope
  | RoomTargetedEnvelope
  | RoomFilteredEnvelope;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEnvelope(raw: unknown): RoomEnvelope | null {
  if (!isRecord(raw)) {
    return null;
  }

  const parsedEvent = serverEventSchema.safeParse(raw.event);

  if (!parsedEvent.success) {
    return null;
  }

  const event = parsedEvent.data;

  if (raw.type === "broadcast") {
    const excludePlayerId =
      typeof raw.excludePlayerId === "string" && raw.excludePlayerId.length > 0
        ? (raw.excludePlayerId as PlayerId)
        : undefined;

    return excludePlayerId
      ? { type: "broadcast", event, excludePlayerId }
      : { type: "broadcast", event };
  }

  if (raw.type === "targeted") {
    if (typeof raw.targetPlayerId !== "string" || raw.targetPlayerId.length === 0) {
      return null;
    }

    return {
      type: "targeted",
      event,
      targetPlayerId: raw.targetPlayerId as PlayerId,
    };
  }

  if (raw.type === "filtered") {
    if (!Array.isArray(raw.audiencePlayerIds)) {
      return null;
    }

    const audiencePlayerIds = raw.audiencePlayerIds.filter(
      (value): value is PlayerId =>
        typeof value === "string" && value.length > 0,
    );

    return { type: "filtered", event, audiencePlayerIds };
  }

  return null;
}

function deliverToLocalRoom(roomCode: RoomCode, envelope: RoomEnvelope): void {
  for (const socketId of getRoomSocketIds(roomCode)) {
    const entry = getSocket(socketId);

    if (!entry) {
      continue;
    }

    const playerId = entry.playerId;

    if (envelope.type === "broadcast") {
      if (envelope.excludePlayerId && playerId === envelope.excludePlayerId) {
        continue;
      }
    } else if (envelope.type === "targeted") {
      if (playerId !== envelope.targetPlayerId) {
        continue;
      }
    } else if (
      !playerId ||
      !envelope.audiencePlayerIds.includes(playerId)
    ) {
      continue;
    }

    sendEvent(entry.ws, envelope.event);
  }
}

const activeRoomSubscriptions = new Map<RoomCode, () => void>();

/** Subscribe this pod to a room's Pub/Sub channel once. */
export function ensureRoomSubscription(rawRoomCode: string): void {
  const roomCode = normalizeRoomCode(rawRoomCode) as RoomCode;

  if (activeRoomSubscriptions.has(roomCode)) {
    return;
  }

  const unsubscribe = subscribeToRoom(roomCode, (payload) => {
    const envelope = parseEnvelope(payload);

    if (!envelope) {
      return;
    }

    deliverToLocalRoom(roomCode, envelope);
  });

  activeRoomSubscriptions.set(roomCode, unsubscribe);
}

/**
 * Reconcile active Pub/Sub subscriptions with the local socket registry.
 * Call after sockets join, leave, disconnect, or are replaced.
 */
export function syncRoomSubscriptions(): void {
  for (const [roomCode, unsubscribe] of [...activeRoomSubscriptions]) {
    if (!socketsByRoom.has(roomCode)) {
      unsubscribe();
      activeRoomSubscriptions.delete(roomCode);
    }
  }

  for (const roomCode of socketsByRoom.keys()) {
    ensureRoomSubscription(roomCode);
  }
}

/** Unsubscribe from every room channel (used during graceful shutdown). */
export function stopRoomSubscriptions(): void {
  for (const unsubscribe of activeRoomSubscriptions.values()) {
    unsubscribe();
  }

  activeRoomSubscriptions.clear();
}

export async function publishBroadcast(
  rawRoomCode: string,
  event: ServerEvent,
  options: { excludePlayerId?: PlayerId } = {},
): Promise<void> {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const envelope: RoomBroadcastEnvelope = options.excludePlayerId
    ? { type: "broadcast", event, excludePlayerId: options.excludePlayerId }
    : { type: "broadcast", event };

  await publishRoomEvent(roomCode, envelope);
}

export async function publishTargeted(
  rawRoomCode: string,
  targetPlayerId: PlayerId,
  event: ServerEvent,
): Promise<void> {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const envelope: RoomTargetedEnvelope = {
    type: "targeted",
    event,
    targetPlayerId,
  };

  await publishRoomEvent(roomCode, envelope);
}

export async function publishFiltered(
  rawRoomCode: string,
  audiencePlayerIds: PlayerId[],
  event: ServerEvent,
): Promise<void> {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const envelope: RoomFilteredEnvelope = {
    type: "filtered",
    event,
    audiencePlayerIds,
  };

  await publishRoomEvent(roomCode, envelope);
}

/**
 * Deliver an event to one player, sending directly when their socket is local
 * and falling back to Redis Pub/Sub for sockets on other pods.
 */
export async function sendEventToPlayer(
  rawRoomCode: string,
  playerId: PlayerId,
  event: ServerEvent,
): Promise<void> {
  const localSocket = getSocketByPlayer(playerId);

  if (localSocket && sendEvent(localSocket.ws, event) === "sent") {
    return;
  }

  await publishTargeted(rawRoomCode, playerId, event);
}
