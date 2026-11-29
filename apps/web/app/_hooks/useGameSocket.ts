"use client";

import {
  clientActionSchema,
  serverEventSchema,
  type ClientAction,
  type ErrorCode,
  type GameOver,
  type RoomSnapshot,
  type RoundSummary,
  type ServerEvent,
  type Stroke,
  type StrokeEntry,
} from "@doodly/shared";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import {
  savePlayerId,
  savePlayerName,
  saveRoomCode,
} from "../_lib/room-session";
import { resolveWebSocketUrl } from "../_lib/ws-url";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export type GameSocketError = {
  code: ErrorCode;
  message: string;
};

export type GameSocketState = {
  status: ConnectionStatus;
  connectionError: string | null;
  room: RoomSnapshot | null;
  wordChoices: string[] | null;
  drawerWord: string | null;
  roundSummary: RoundSummary | null;
  gameOver: GameOver | null;
  error: GameSocketError | null;
};

export const INITIAL_GAME_SOCKET_STATE: GameSocketState = {
  status: "idle",
  connectionError: null,
  room: null,
  wordChoices: null,
  drawerWord: null,
  roundSummary: null,
  gameOver: null,
  error: null,
};

type GameSocketReducerAction =
  | { type: "socket/connecting" }
  | { type: "socket/open" }
  | { type: "socket/idle" }
  | { type: "socket/error"; message: string }
  | { type: "socket/closed"; message: string | null }
  | { type: "socket/reconnecting"; message: string | null }
  | { type: "server/event"; event: ServerEvent }
  | { type: "local/stroke"; stroke: Stroke }
  | { type: "local/undo" }
  | { type: "local/clear" }
  | { type: "local/word_pick"; word: string }
  | { type: "room/reset" }
  | { type: "error/dismiss" };

/** Keep each canvas action under the server's 256-point per-frame cap. */
const MAX_POINTS_PER_DRAW_FRAME = 200;

/** WebSocket close code for "service restart" (RFC 6455 / 1012). */
const SERVICE_RESTART_CLOSE_CODE = 1012;
const RESTART_RECONNECT_MIN_DELAY_MS = 150;
const RESTART_RECONNECT_JITTER_MS = 350;
const RECONNECT_BASE_DELAY_MS = 500;
const RECONNECT_MAX_DELAY_MS = 10_000;

function sendClientAction(socket: WebSocket, action: ClientAction): boolean {
  if (socket.readyState !== WebSocket.OPEN) {
    return false;
  }

  const parsed = clientActionSchema.safeParse(action);

  if (!parsed.success) {
    return false;
  }

  try {
    socket.send(JSON.stringify(parsed.data));
    return true;
  } catch {
    return false;
  }
}

function splitStrokeForFrames(stroke: Stroke): Stroke[] {
  if (stroke.points.length <= MAX_POINTS_PER_DRAW_FRAME) {
    return [stroke];
  }

  const chunks: Stroke[] = [];
  let start = 0;

  while (start < stroke.points.length) {
    const end = Math.min(
      stroke.points.length,
      start + MAX_POINTS_PER_DRAW_FRAME,
    );

    chunks.push({
      ...stroke,
      points: stroke.points.slice(start, end),
    });

    if (end >= stroke.points.length) {
      break;
    }

    // Overlap one point so consecutive chunks join seamlessly.
    start = end - 1;
  }

  return chunks;
}

function sortPlayersByScore<T extends { score: number }>(players: T[]): T[] {
  return [...players].sort((a, b) => b.score - a.score);
}

function withRoom(
  state: GameSocketState,
  update: (room: RoomSnapshot) => RoomSnapshot,
): GameSocketState {
  if (!state.room) {
    return state;
  }

  return { ...state, room: update(state.room) };
}

function applyServerEvent(
  state: GameSocketState,
  event: ServerEvent,
): GameSocketState {
  switch (event.type) {
    case "room:snapshot": {
      const snapshot = {
        ...event.snapshot,
        players: sortPlayersByScore(
          event.snapshot.players.filter((player) => player.isConnected),
        ),
      };
      const sameRoom = state.room?.roomCode === snapshot.roomCode;
      const keepSummary = sameRoom && snapshot.phase === "round_summary";
      const keepGameOver = sameRoom && snapshot.phase === "game_over";

      return {
        ...state,
        room: snapshot,
        wordChoices: snapshot.wordChoices ?? null,
        drawerWord: snapshot.drawerWord ?? null,
        roundSummary: keepSummary ? state.roundSummary : null,
        gameOver: keepGameOver ? state.gameOver : null,
        error: null,
      };
    }

    case "player:joined":
      return withRoom(state, (room) => {
        const exists = room.players.some(
          (player) => player.id === event.player.id,
        );
        const players = exists
          ? room.players.map((player) =>
              player.id === event.player.id ? event.player : player,
            )
          : [...room.players, event.player];

        return { ...room, players: sortPlayersByScore(players) };
      });

    case "player:left":
      return withRoom(state, (room) => ({
        ...room,
        players: room.players.filter(
          (player) => player.id !== event.playerId,
        ),
        guessedPlayerIds: room.guessedPlayerIds.filter(
          (playerId) => playerId !== event.playerId,
        ),
      }));

    case "phase:changed": {
      if (!state.room) {
        return state;
      }

      const room = state.room;
      const nextPhase = event.phase;
      const isDrawer = event.drawerId !== null && event.drawerId === room.you;

      let drawerWord: string | null = null;

      if (nextPhase === "drawing" && isDrawer) {
        drawerWord = state.drawerWord ?? room.drawerWord ?? null;
      }

      const wordChoices = nextPhase === "choosing" ? state.wordChoices : null;
      const roundSummary =
        nextPhase === "round_summary" ? state.roundSummary : null;
      const gameOver = nextPhase === "game_over" ? state.gameOver : null;

      return {
        ...state,
        wordChoices,
        drawerWord,
        roundSummary,
        gameOver,
        room: {
          ...room,
          phase: event.phase,
          round: event.round,
          totalRounds: event.totalRounds,
          drawerId: event.drawerId,
          phaseEndsAt: event.phaseEndsAt,
          wordHint: event.wordHint,
          drawerWord,
          wordChoices,
        },
      };
    }

    case "word:choices":
      return {
        ...state,
        wordChoices: event.words,
        drawerWord: null,
        room: state.room
          ? {
              ...state.room,
              wordChoices: event.words,
              drawerWord: null,
            }
          : null,
      };

    case "stroke:added": {
      const entry: StrokeEntry = {
        playerId: event.playerId,
        stroke: event.stroke,
      };

      return withRoom(state, (room) => ({
        ...room,
        strokes: [...room.strokes, entry],
      }));
    }

    case "canvas:undone":
      return withRoom(state, (room) => ({
        ...room,
        strokes: room.strokes.filter(
          (entry) => entry.stroke.id !== event.strokeId,
        ),
      }));

    case "canvas:cleared":
      return withRoom(state, (room) => ({ ...room, strokes: [] }));

    case "chat:guess_result":
      return withRoom(state, (room) => {
        if (room.chat.some((entry) => entry.id === event.result.id)) {
          return room;
        }

        const guessedPlayerIds =
          event.result.outcome === "correct" &&
          !room.guessedPlayerIds.includes(event.result.playerId)
            ? [...room.guessedPlayerIds, event.result.playerId]
            : room.guessedPlayerIds;

        return {
          ...room,
          chat: [...room.chat, event.result],
          guessedPlayerIds,
        };
      });

    case "round:summary": {
      const summary = event.summary;
      const scores = new Map(
        summary.results.map((result) => [result.playerId, result.totalScore]),
      );

      return {
        ...state,
        roundSummary: summary,
        room: state.room
          ? {
              ...state.room,
              players: sortPlayersByScore(
                state.room.players.map((player) => {
                  const score = scores.get(player.id);
                  return score === undefined ? player : { ...player, score };
                }),
              ),
            }
          : null,
      };
    }

    case "game:over": {
      const result = event.result;
      const scores = new Map(
        result.finalScores.map((score) => [score.playerId, score.score]),
      );

      return {
        ...state,
        gameOver: result,
        room: state.room
          ? {
              ...state.room,
              phase: "game_over",
              players: sortPlayersByScore(
                state.room.players.map((player) => {
                  const score = scores.get(player.id);
                  return score === undefined ? player : { ...player, score };
                }),
              ),
            }
          : null,
      };
    }

    case "error":
      return {
        ...state,
        error: { code: event.code, message: event.message },
      };
  }
}

export function gameSocketReducer(
  state: GameSocketState,
  action: GameSocketReducerAction,
): GameSocketState {
  switch (action.type) {
    case "socket/connecting":
      return { ...state, status: "connecting", connectionError: null };

    case "socket/open":
      return { ...state, status: "connected", connectionError: null };

    case "socket/idle":
      return { ...state, status: "idle", connectionError: null };

    case "socket/error":
      return {
        ...state,
        status: "error",
        connectionError: action.message,
      };

    case "socket/closed":
      return {
        ...state,
        status: "disconnected",
        connectionError: state.connectionError ?? action.message,
      };

    case "socket/reconnecting":
      return {
        ...state,
        status: "reconnecting",
        connectionError: action.message ?? state.connectionError,
      };

    case "server/event":
      return applyServerEvent(state, action.event);

    case "local/stroke":
      return withRoom(state, (room) => ({
        ...room,
        strokes: [
          ...room.strokes,
          { playerId: room.you, stroke: action.stroke },
        ],
      }));

    case "local/undo":
      return withRoom(state, (room) => {
        const lastEntry = room.strokes[room.strokes.length - 1];

        if (!lastEntry) {
          return room;
        }

        let start = room.strokes.length - 1;

        while (
          start > 0 &&
          room.strokes[start - 1]?.stroke.id === lastEntry.stroke.id
        ) {
          start -= 1;
        }

        return { ...room, strokes: room.strokes.slice(0, start) };
      });

    case "local/clear":
      return withRoom(state, (room) => ({ ...room, strokes: [] }));

    case "local/word_pick":
      return {
        ...state,
        wordChoices: null,
        drawerWord: action.word,
        room: state.room
          ? {
              ...state.room,
              wordChoices: null,
              drawerWord: action.word,
            }
          : null,
      };

    case "room/reset":
      return {
        ...state,
        room: null,
        wordChoices: null,
        drawerWord: null,
        roundSummary: null,
        gameOver: null,
        error: null,
      };

    case "error/dismiss":
      return { ...state, error: null };
  }
}

export type GameSocketActions = {
  connect: () => void;
  disconnect: () => void;
  quickJoin: (name: string) => boolean;
  createRoom: (name: string, isPrivate?: boolean) => boolean;
  joinRoom: (code: string, name: string) => boolean;
  leaveRoom: () => boolean;
  startGame: () => boolean;
  pickWord: (word: string) => boolean;
  playAgain: () => boolean;
  sendStroke: (stroke: Stroke) => boolean;
  undoStroke: () => boolean;
  clearCanvas: () => boolean;
  sendGuess: (text: string) => boolean;
  resetRoom: () => void;
  dismissError: () => void;
};

export type UseGameSocketResult = {
  state: GameSocketState;
  actions: GameSocketActions;
};

function normalizeCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function useGameSocket(
  options: { autoConnect?: boolean } = {},
): UseGameSocketResult {
  const { autoConnect = true } = options;
  const [state, dispatch] = useReducer(
    gameSocketReducer,
    INITIAL_GAME_SOCKET_STATE,
  );
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const manuallyDisconnectedRef = useRef(false);
  const connectRef = useRef<() => void>(() => {});
  const hasConnectedRef = useRef(false);
  const pendingJoinActionRef = useRef<ClientAction | null>(null);
  const rejoinTargetRef = useRef<{ code: string; name: string } | null>(null);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current === null || typeof window === "undefined") {
      return;
    }

    window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
  }, []);

  const scheduleReconnect = useCallback(
    (closeCode: number, message: string | null) => {
      if (
        typeof window === "undefined" ||
        manuallyDisconnectedRef.current
      ) {
        return;
      }

      clearReconnectTimer();

      let delay: number;

      if (closeCode === SERVICE_RESTART_CLOSE_CODE) {
        // 1012 means the server is restarting; it should be back momentarily.
        reconnectAttemptRef.current = 0;
        delay = Math.round(
          RESTART_RECONNECT_MIN_DELAY_MS +
            Math.random() * RESTART_RECONNECT_JITTER_MS,
        );
      } else {
        const attempt = reconnectAttemptRef.current;
        const exponential = Math.min(
          RECONNECT_MAX_DELAY_MS,
          RECONNECT_BASE_DELAY_MS * 2 ** attempt,
        );
        // Equal jitter: wait between half and the full exponential delay.
        delay = Math.round(exponential * (0.5 + Math.random() * 0.5));
        reconnectAttemptRef.current = attempt + 1;
      }

      dispatch({ type: "socket/reconnecting", message });

      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        connectRef.current();
      }, delay);
    },
    [clearReconnectTimer],
  );

  const connect = useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    clearReconnectTimer();
    manuallyDisconnectedRef.current = false;

    const existing = socketRef.current;

    if (
      existing &&
      (existing.readyState === WebSocket.CONNECTING ||
        existing.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    const resolved = resolveWebSocketUrl();

    if (!resolved.ok) {
      dispatch({ type: "socket/error", message: resolved.message });
      return;
    }

    dispatch({ type: "socket/connecting" });

    let socket: WebSocket;

    try {
      socket = new WebSocket(resolved.url);
    } catch {
      const message = "Could not open a connection to the game server.";
      dispatch({ type: "socket/error", message });
      scheduleReconnect(-1, message);
      return;
    }

    socketRef.current = socket;

    socket.onopen = () => {
      if (socketRef.current !== socket) {
        return;
      }

      reconnectAttemptRef.current = 0;
      dispatch({ type: "socket/open" });

      if (hasConnectedRef.current) {
        const rejoinTarget = rejoinTargetRef.current;

        if (rejoinTarget) {
          sendClientAction(socket, {
            type: "room:join",
            name: rejoinTarget.name,
            code: rejoinTarget.code,
          });
        } else if (pendingJoinActionRef.current) {
          sendClientAction(socket, pendingJoinActionRef.current);
        }
      }

      hasConnectedRef.current = true;
    };

    socket.onmessage = (messageEvent) => {
      if (socketRef.current !== socket || typeof messageEvent.data !== "string") {
        return;
      }

      let payload: unknown;

      try {
        payload = JSON.parse(messageEvent.data);
      } catch {
        return;
      }

      const parsed = serverEventSchema.safeParse(payload);

      if (!parsed.success) {
        return;
      }

      dispatch({ type: "server/event", event: parsed.data });
    };

    socket.onerror = () => {
      if (socketRef.current !== socket) {
        return;
      }

      dispatch({
        type: "socket/error",
        message: "Connection error. Is the game server running?",
      });
    };

    socket.onclose = (closeEvent) => {
      if (socketRef.current !== socket) {
        return;
      }

      socketRef.current = null;
      const reason = closeEvent.reason.trim();
      const message = closeEvent.wasClean
        ? reason || null
        : "Connection to the game server was lost.";

      dispatch({ type: "socket/closed", message });

      if (!manuallyDisconnectedRef.current) {
        scheduleReconnect(closeEvent.code, message);
      }
    };
  }, [clearReconnectTimer, scheduleReconnect]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const disconnect = useCallback(() => {
    manuallyDisconnectedRef.current = true;
    clearReconnectTimer();
    reconnectAttemptRef.current = 0;
    hasConnectedRef.current = false;
    pendingJoinActionRef.current = null;
    rejoinTargetRef.current = null;

    const socket = socketRef.current;
    socketRef.current = null;

    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;

      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close(1000, "Client left");
      }
    }

    dispatch({ type: "socket/idle" });
  }, [clearReconnectTimer]);

  const send = useCallback((action: ClientAction): boolean => {
    const socket = socketRef.current;

    if (!socket) {
      return false;
    }

    return sendClientAction(socket, action);
  }, []);

  const quickJoin = useCallback(
    (name: string) => {
      const action: ClientAction = {
        type: "room:quick_join",
        name: name.trim(),
      };
      const ok = send(action);

      if (ok) {
        pendingJoinActionRef.current = action;
      }

      return ok;
    },
    [send],
  );

  const createRoom = useCallback(
    (name: string, isPrivate = false) => {
      const action: ClientAction = {
        type: "room:create",
        name: name.trim(),
        ...(isPrivate ? { isPrivate: true } : {}),
      };
      const ok = send(action);

      if (ok) {
        pendingJoinActionRef.current = action;
      }

      return ok;
    },
    [send],
  );

  const joinRoom = useCallback(
    (code: string, name: string) => {
      const action: ClientAction = {
        type: "room:join",
        name: name.trim(),
        code: normalizeCode(code),
      };
      const ok = send(action);

      if (ok) {
        pendingJoinActionRef.current = action;
      }

      return ok;
    },
    [send],
  );

  const leaveRoom = useCallback(() => {
    const ok = send({ type: "room:leave" });

    pendingJoinActionRef.current = null;
    rejoinTargetRef.current = null;
    dispatch({ type: "room/reset" });

    return ok;
  }, [send]);

  const startGame = useCallback(
    () => send({ type: "game:start" }),
    [send],
  );

  const pickWord = useCallback(
    (word: string) => {
      const ok = send({ type: "word:pick", word });

      if (ok) {
        dispatch({ type: "local/word_pick", word });
      }

      return ok;
    },
    [send],
  );

  const playAgain = useCallback(
    () => send({ type: "game:play_again" }),
    [send],
  );

  const sendStroke = useCallback(
    (stroke: Stroke) => {
      const chunks = splitStrokeForFrames(stroke);
      let sentAny = false;

      for (const chunk of chunks) {
        if (!send({ type: "canvas:stroke", stroke: chunk })) {
          break;
        }

        sentAny = true;
      }

      if (sentAny) {
        dispatch({ type: "local/stroke", stroke });
      }

      return sentAny;
    },
    [send],
  );

  const undoStroke = useCallback(() => {
    const ok = send({ type: "canvas:undo" });

    if (ok) {
      dispatch({ type: "local/undo" });
    }

    return ok;
  }, [send]);

  const clearCanvas = useCallback(() => {
    const ok = send({ type: "canvas:clear" });

    if (ok) {
      dispatch({ type: "local/clear" });
    }

    return ok;
  }, [send]);

  const sendGuess = useCallback(
    (text: string) => {
      const trimmed = text.trim();

      if (!trimmed) {
        return false;
      }

      return send({ type: "chat:guess", text: trimmed });
    },
    [send],
  );

  const resetRoom = useCallback(() => {
    pendingJoinActionRef.current = null;
    rejoinTargetRef.current = null;
    dispatch({ type: "room/reset" });
  }, []);

  const dismissError = useCallback(() => {
    dispatch({ type: "error/dismiss" });
  }, []);

  useEffect(() => {
    if (!autoConnect) {
      return;
    }

    connect();

    return () => {
      disconnect();
    };
  }, [autoConnect, connect, disconnect]);

  const playerId = state.room?.you ?? null;
  const roomCode = state.room?.roomCode ?? null;
  const playerName =
    state.room?.players.find((player) => player.id === state.room?.you)?.name ??
    null;

  useEffect(() => {
    if (roomCode) {
      saveRoomCode(roomCode);
    }

    if (playerId) {
      savePlayerId(playerId);
    }

    if (playerName) {
      savePlayerName(playerName);
    }

    if (roomCode && playerName) {
      rejoinTargetRef.current = { code: roomCode, name: playerName };
    }
  }, [playerId, playerName, roomCode]);

  const actions = useMemo<GameSocketActions>(
    () => ({
      connect,
      disconnect,
      quickJoin,
      createRoom,
      joinRoom,
      leaveRoom,
      startGame,
      pickWord,
      playAgain,
      sendStroke,
      undoStroke,
      clearCanvas,
      sendGuess,
      resetRoom,
      dismissError,
    }),
    [
      connect,
      disconnect,
      quickJoin,
      createRoom,
      joinRoom,
      leaveRoom,
      startGame,
      pickWord,
      playAgain,
      sendStroke,
      undoStroke,
      clearCanvas,
      sendGuess,
      resetRoom,
      dismissError,
    ],
  );

  return { state, actions };
}
