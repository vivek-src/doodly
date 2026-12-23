import { env } from "./env.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pingRedis, disconnectRedis } from "@doodly/redis";
import {
  handleClientAction,
  handleClientDisconnect,
  handleRoomTimer,
} from "./handlers.js";
import { startTimerCoordinator } from "./modules/game/timerLease.js";
import { stopRoomSubscriptions } from "./modules/rooms/roomSync.js";
import { attachWebSocketServer } from "./ws/server.js";

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
): void {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function handleHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  let pathname: string;

  try {
    pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    sendJson(response, 400, { error: "Bad Request" });
    return;
  }

  if (pathname === "/health" || pathname === "/healthz" || pathname === "/ready") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: "Method Not Allowed" });
      return;
    }

    const redisReady = await pingRedis();

    sendJson(response, redisReady ? 200 : 503, {
      status: redisReady ? "ok" : "degraded",
      redis: redisReady ? "up" : "down",
      uptimeSeconds: Math.round(process.uptime()),
    });
    return;
  }

  sendJson(response, 404, { error: "Not Found" });
}

const server = createServer((request, response) => {
  void handleHttpRequest(request, response).catch((error) => {
    console.error("[http] Request handling failed", error);

    if (!response.headersSent) {
      sendJson(response, 500, { error: "Internal Server Error" });
    } else {
      response.end();
    }
  });
});

const wsServer = attachWebSocketServer(server, {
  path: env.wsPath,
  onAction: handleClientAction,
  onDisconnect: (client) => handleClientDisconnect(client),
});

const stopTimerCoordinator = startTimerCoordinator({
  onRoomDue: async (context) => {
    try {
      await handleRoomTimer(context);
    } catch (error) {
      console.error(
        `[timer] Room ${context.roomCode} timer handler failed`,
        error,
      );
    }
  },
});

server.on("error", (error) => {
  console.error("[ws-server] HTTP server error", error);
  process.exitCode = 1;
});

server.listen(env.port, env.host, () => {
  const address = server.address();
  const listeningPort =
    typeof address === "object" && address ? address.port : env.port;

  console.log(
    `[ws-server] listening on http://${env.host}:${listeningPort} (ws path ${env.wsPath})`,
  );

  if (!process.env.REDIS_URL) {
    console.warn(
      "[ws-server] REDIS_URL is not set; room and game handlers will fail until it is configured.",
    );
  }
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`[ws-server] ${signal} received, shutting down...`);

  try {
    stopTimerCoordinator();
    stopRoomSubscriptions();
    await wsServer.close();
    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        server.closeAllConnections();
        resolve();
      }, 3_000);
      forceTimer.unref();

      server.close(() => {
        clearTimeout(forceTimer);
        resolve();
      });
      server.closeIdleConnections?.();
    });
    await disconnectRedis();
  } catch (error) {
    console.error("[ws-server] Error during shutdown", error);
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT").finally(() => process.exit(0));
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM").finally(() => process.exit(0));
});

process.on("unhandledRejection", (reason) => {
  console.error("[ws-server] Unhandled rejection", reason);
});

process.on("uncaughtException", (error) => {
  console.error("[ws-server] Uncaught exception", error);
});
