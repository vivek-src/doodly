import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import {
  clientActionSchema,
  type ClientAction,
  type ErrorCode,
  type ServerEvent,
} from "@doodly/shared";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  getSocket,
  registerSocket,
  removeSocket,
  setSocketAlive,
} from "./registry";

export const DEFAULT_WS_PATH = "/ws";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_MAX_PAYLOAD_BYTES = 1024 * 1024;
const CLOSE_GRACE_MS = 1_000;
const INVALID_PAYLOAD_MESSAGE = "Invalid message payload.";
const INTERNAL_ERROR_MESSAGE = "Internal server error.";

export type WsClient = {
  readonly id: string;
  /** Serialize and send a typed server event; returns false if the socket is closed. */
  send(event: ServerEvent): boolean;
  close(code?: number, reason?: string): void;
};

export type WsActionHandler = (
  action: ClientAction,
  client: WsClient,
) => void | Promise<void>;

export type WsConnectHandler = (client: WsClient) => void | Promise<void>;

export type WsDisconnectHandler = (
  client: WsClient,
  details: { code: number; reason: string },
) => void | Promise<void>;

export type WsServerOptions = {
  /** Upgrade path, e.g. `/ws`. */
  path?: string;
  onAction?: WsActionHandler;
  onConnect?: WsConnectHandler;
  onDisconnect?: WsDisconnectHandler;
  /** Ping/pong heartbeat interval. Set to 0 to disable. */
  heartbeatIntervalMs?: number;
  /** Maximum incoming frame size in bytes. */
  maxPayloadBytes?: number;
};

export type DoodlyWsServer = {
  readonly wss: WebSocketServer;
  /** Live local connections keyed by socket id. */
  readonly clients: ReadonlyMap<string, WsClient>;
  close(): Promise<void>;
};

function logError(message: string, error: unknown): void {
  console.error(`[ws] ${message}`, error);
}

function sendError(client: WsClient, code: ErrorCode, message: string): void {
  client.send({ type: "error", code, message });
}

function rejectUpgrade(
  socket: Duplex,
  statusCode: number,
  statusText: string,
): void {
  socket.end(
    `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

function decodeText(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }

  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }

  return data.toString("utf8");
}

function parseClientAction(raw: string): ClientAction | null {
  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }

  const result = clientActionSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** Serialize and send a typed server event to one socket. */
export function sendEvent(socket: WebSocket, event: ServerEvent): boolean {
  if (socket.readyState !== WebSocket.OPEN) {
    return false;
  }

  socket.send(JSON.stringify(event));
  return true;
}

/**
 * Attach the WebSocket transport to an existing Node HTTP server.
 *
 * Handles `/ws` upgrades, validates incoming frames against the shared action
 * schema, dispatches valid actions, and maintains ping/pong heartbeats.
 */
export function attachWebSocketServer(
  server: HttpServer,
  options: WsServerOptions = {},
): DoodlyWsServer {
  const {
    path = DEFAULT_WS_PATH,
    onAction,
    onConnect,
    onDisconnect,
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
    maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES,
  } = options;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
  });

  const clients = new Map<string, WsClient>();
  let isClosing = false;
  let closePromise: Promise<void> | null = null;

  wss.on("error", (error) => {
    logError("WebSocket server error", error);
  });

  const handleUpgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void => {
    if (isClosing) {
      rejectUpgrade(socket, 503, "Service Unavailable");
      return;
    }

    let pathname: string;

    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }

    if (pathname !== path) {
      rejectUpgrade(socket, 404, "Not Found");
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  };

  server.on("upgrade", handleUpgrade);

  wss.on("connection", (socket) => {
    const id = randomUUID();
    const client: WsClient = {
      id,
      send: (event) => sendEvent(socket, event),
      close: (code = 1000, reason = "") => {
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          socket.close(code, reason);
        }
      },
    };

    clients.set(id, client);
    registerSocket(id, socket);

    socket.on("pong", () => {
      setSocketAlive(id, true);
    });

    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        sendError(client, "INVALID_PAYLOAD", INVALID_PAYLOAD_MESSAGE);
        return;
      }

      const action = parseClientAction(decodeText(data));

      if (!action) {
        sendError(client, "INVALID_PAYLOAD", INVALID_PAYLOAD_MESSAGE);
        return;
      }

      if (!onAction) {
        sendError(client, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE);
        return;
      }

      void (async () => {
        try {
          await onAction(action, client);
        } catch (error) {
          logError(`Action handler failed for client ${id}`, error);
          sendError(client, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE);
        }
      })();
    });

    socket.on("error", (error) => {
      logError(`Socket error for client ${id}`, error);
    });

    socket.on("close", (code, reason) => {
      clients.delete(id);
      removeSocket(id);

      if (!onDisconnect) {
        return;
      }

      void (async () => {
        try {
          await onDisconnect(client, {
            code,
            reason: reason.toString("utf8"),
          });
        } catch (error) {
          logError(`Disconnect handler failed for client ${id}`, error);
        }
      })();
    });

    if (onConnect) {
      void (async () => {
        try {
          await onConnect(client);
        } catch (error) {
          logError(`Connect handler failed for client ${id}`, error);
          sendError(client, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE);
        }
      })();
    }
  });

  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      for (const id of clients.keys()) {
        const entry = getSocket(id);

        if (!entry || entry.ws.readyState !== WebSocket.OPEN) {
          continue;
        }

        if (!entry.isAlive) {
          entry.ws.terminate();
          continue;
        }

        setSocketAlive(id, false);
        entry.ws.ping();
      }
    }, heartbeatIntervalMs);

    heartbeatTimer.unref();
  }

  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }

    isClosing = true;
    server.off("upgrade", handleUpgrade);

    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }

    for (const socket of wss.clients) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.close(1001, "Server shutting down");
      } else {
        socket.terminate();
      }
    }

    closePromise = new Promise<void>((resolve) => {
      const forceCloseTimer = setTimeout(() => {
        for (const socket of wss.clients) {
          socket.terminate();
        }
      }, CLOSE_GRACE_MS);
      forceCloseTimer.unref();

      wss.close(() => {
        clearTimeout(forceCloseTimer);
        resolve();
      });
    });

    return closePromise;
  };

  return {
    wss,
    clients,
    close,
  };
}
