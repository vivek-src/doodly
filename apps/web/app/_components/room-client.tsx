"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { playerNameSchema } from "@doodly/shared";
import { useGameSocket } from "../_hooks/useGameSocket";
import {
  readPlayerName,
  readRoomIntent,
  saveRoomCode,
} from "../_lib/room-session";
import { RoomWindow } from "./room-window";

export function RoomClient({ roomCode }: { roomCode?: string }) {
  const router = useRouter();
  const { state, actions } = useGameSocket({ autoConnect: true });
  const joinSentRef = useRef(false);

  useEffect(() => {
    if (state.room?.roomCode) {
      saveRoomCode(state.room.roomCode);
    }
  }, [state.room?.roomCode]);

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
      router.replace("/");
      return;
    }

    const name = parsedName.data;
    let sent = false;

    if (roomCode) {
      sent = actions.joinRoom(roomCode, name);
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
