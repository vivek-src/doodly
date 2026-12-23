import type { Redis } from "ioredis";
import { getRedisPub, getRedisSub } from "./client.js";
import { roomEventsChannel } from "./keys.js";

export type RoomEventHandler = (event: unknown) => void;

const handlersByChannel = new Map<string, Set<RoomEventHandler>>();
let subscriberClient: Redis | null = null;

function logError(message: string, error: unknown): void {
  console.error(`[redis:pubsub] ${message}`, error);
}

function handleMessage(channel: string, rawMessage: string): void {
  const handlers = handlersByChannel.get(channel);

  if (!handlers || handlers.size === 0) {
    return;
  }

  let event: unknown;

  try {
    event = JSON.parse(rawMessage);
  } catch (error) {
    logError(`Skipping malformed message on ${channel}`, error);
    return;
  }

  // Snapshot so a handler unsubscribing during dispatch cannot skip others.
  for (const handler of [...handlers]) {
    try {
      handler(event);
    } catch (error) {
      logError(`Room event handler failed on ${channel}`, error);
    }
  }
}

function ensureSubscriber(): Redis {
  const sub = getRedisSub();

  if (subscriberClient !== sub) {
    sub.on("message", handleMessage);
    subscriberClient = sub;
  }

  return sub;
}

/** Serialize an event and publish it to the room's broadcast channel. */
export async function publishRoomEvent<T = unknown>(
  code: string,
  event: T,
): Promise<number> {
  const channel = roomEventsChannel(code);
  const payload = JSON.stringify(event);

  if (payload === undefined) {
    throw new Error(`Cannot publish undefined event to ${channel}.`);
  }

  return getRedisPub().publish(channel, payload);
}

/**
 * Subscribe one local handler to a room's events.
 *
 * The pod keeps a single Redis SUBSCRIBE per room and fans messages out to
 * every local handler. UNSUBSCRIBE runs only when the last handler detaches.
 */
export function subscribeToRoom(
  code: string,
  handler: RoomEventHandler,
): () => void {
  const channel = roomEventsChannel(code);
  let handlers = handlersByChannel.get(channel);

  if (!handlers) {
    handlers = new Set<RoomEventHandler>();
    handlersByChannel.set(channel, handlers);
  }

  handlers.add(handler);

  if (handlers.size === 1) {
    const sub = ensureSubscriber();
    void sub.subscribe(channel).catch((error) => {
      logError(`Failed to subscribe to ${channel}`, error);
    });
  }

  let active = true;

  return () => {
    if (!active) {
      return;
    }
    active = false;

    const current = handlersByChannel.get(channel);

    if (!current || !current.delete(handler)) {
      return;
    }

    if (current.size > 0) {
      return;
    }

    handlersByChannel.delete(channel);

    if (subscriberClient) {
      void subscriberClient.unsubscribe(channel).catch((error) => {
        logError(`Failed to unsubscribe from ${channel}`, error);
      });
    }
  };
}
