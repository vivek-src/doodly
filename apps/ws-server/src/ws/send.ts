import type { ServerEvent } from "@doodly/shared";
import { WebSocket } from "ws";

/** Above this, droppable live frames are skipped for a slow socket. */
export const DEFAULT_SOFT_BUFFER_LIMIT_BYTES = 512 * 1024;

/** Above this, the socket is closed so its send buffer cannot grow unbounded. */
export const DEFAULT_HARD_BUFFER_LIMIT_BYTES = 2 * 1024 * 1024;

const SLOW_CLIENT_CLOSE_CODE = 1013;
const SLOW_CLIENT_CLOSE_REASON = "Client too slow";

export type SendOutcome =
  | "sent"
  | "dropped"
  | "closed"
  | "not-open"
  | "failed";

export type SendOptions = {
  /** Override whether this frame may be dropped under soft backpressure. */
  droppable?: boolean;
  softLimitBytes?: number;
  hardLimitBytes?: number;
};

/** Only live stroke frames are safe to skip; the rest carry game state. */
export function isDroppableEvent(event: ServerEvent): boolean {
  return event.type === "stroke:added";
}

function closeSlowSocket(socket: WebSocket): void {
  try {
    socket.close(SLOW_CLIENT_CLOSE_CODE, SLOW_CLIENT_CLOSE_REASON);
  } catch {
    socket.terminate();
  }
}

/**
 * Send a typed server event with a per-socket backpressure guard.
 *
 * Checks readiness before every send, drops non-essential frames past the
 * soft buffer limit, and closes sockets that pass the hard limit.
 */
export function sendEvent(
  socket: WebSocket,
  event: ServerEvent,
  options: SendOptions = {},
): SendOutcome {
  if (socket.readyState !== WebSocket.OPEN) {
    return "not-open";
  }

  const {
    droppable = isDroppableEvent(event),
    softLimitBytes = DEFAULT_SOFT_BUFFER_LIMIT_BYTES,
    hardLimitBytes = DEFAULT_HARD_BUFFER_LIMIT_BYTES,
  } = options;

  const bufferedAmount = socket.bufferedAmount;

  if (bufferedAmount >= hardLimitBytes) {
    closeSlowSocket(socket);
    return "closed";
  }

  if (droppable && bufferedAmount >= softLimitBytes) {
    return "dropped";
  }

  try {
    const payload = JSON.stringify(event);

    socket.send(payload, (error) => {
      if (error) {
        socket.terminate();
      }
    });

    return "sent";
  } catch {
    return "failed";
  }
}
