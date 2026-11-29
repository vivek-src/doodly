import { WebSocket } from "ws";
import { setSocketAlive, socketsById } from "./registry.js";

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Run one heartbeat sweep across all live sockets.
 *
 * Sockets that missed the previous ping are terminated; the rest are marked
 * not alive and sent a ping. A pong flips them back to alive before the next
 * sweep.
 */
export function sweepSockets(): void {
  for (const [socketId, entry] of socketsById) {
    const { ws } = entry;

    if (ws.readyState !== WebSocket.OPEN) {
      continue;
    }

    if (!entry.isAlive) {
      ws.terminate();
      continue;
    }

    setSocketAlive(socketId, false);

    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }
}

let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let heartbeatUsers = 0;

/**
 * Start or join the process-wide heartbeat interval.
 *
 * Returns a stop function; the shared interval stops once the last caller
 * stops it.
 */
export function startHeartbeat(
  intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
): () => void {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }

  heartbeatUsers += 1;

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(sweepSockets, intervalMs);
    heartbeatTimer.unref();
  }

  let stopped = false;

  return () => {
    if (stopped) {
      return;
    }

    stopped = true;
    heartbeatUsers -= 1;

    if (heartbeatUsers === 0 && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  };
}
