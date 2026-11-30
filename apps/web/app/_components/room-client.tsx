"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { playerNameSchema, roomCodeSchema } from "@doodly/shared";
import {
  readPlayerName,
  readRoomIntent,
} from "../_lib/room-session";
import { useGameSocketContext } from "./game-socket-provider";
import { RoomWindow } from "./room-window";

function formatRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase();
}

export function RoomClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { state, actions } = useGameSocketContext();
  const roomCode =
    formatRoomCode(searchParams.get("code") ?? "") || undefined;
  const joinSentRef = useRef(false);
  const connectRequestedRef = useRef(false);

  const activeRoomCode = state.room?.roomCode ?? null;

  useEffect(() => {
    if (
      connectRequestedRef.current ||
      state.status === "connected" ||
      state.status === "connecting" ||
      state.status === "reconnecting"
    ) {
      return;
    }

    connectRequestedRef.current = true;
    actions.connect();
  }, [actions, state.status]);

  useEffect(() => {
    if (!activeRoomCode || roomCode === activeRoomCode) {
      return;
    }

    router.replace(`/room?code=${encodeURIComponent(activeRoomCode)}`);
  }, [activeRoomCode, roomCode, router]);

  useEffect(() => {
    if (
      state.status !== "connected" ||
      state.room !== null ||
      joinSentRef.current
    ) {
      return;
    }

    const rawName = readPlayerName()?.trim() ?? "";
    const parsedName = playerNameSchema.safeParse(rawName);

    if (!parsedName.success) {
      router.replace(roomCode ? `/?room=${encodeURIComponent(roomCode)}` : "/");
      return;
    }

    const name = parsedName.data;
    let sent = false;

    if (roomCode) {
      const parsedCode = roomCodeSchema.safeParse(roomCode);

      if (!parsedCode.success) {
        router.replace("/");
        return;
      }

      sent = actions.joinRoom(parsedCode.data, name);
    } else if (readRoomIntent() === "create") {
      sent = actions.createRoom(name, true);
    } else {
      sent = actions.quickJoin(name);
    }

    if (sent) {
      joinSentRef.current = true;
    }
  }, [actions, roomCode, router, state.room, state.status]);

  const handleLeave = () => {
    if (state.room) {
      actions.leaveRoom();
    } else {
      actions.resetRoom();
    }

    actions.disconnect();
    router.push("/");
  };

  return (
    <RoomWindow
      routeRoomCode={roomCode}
      status={state.status}
      connectionError={state.connectionError}
      snapshot={state.room}
      wordChoices={state.wordChoices}
      drawerWord={state.drawerWord}
      roundSummary={state.roundSummary}
      gameOver={state.gameOver}
      error={state.error}
      onDismissError={actions.dismissError}
      onStartGame={actions.startGame}
      onPickWord={actions.pickWord}
      onPlayAgain={actions.playAgain}
      onSendGuess={actions.sendGuess}
      onStroke={actions.sendStroke}
      onUndo={actions.undoStroke}
      onClear={actions.clearCanvas}
      onLeave={handleLeave}
    />
  );
}
