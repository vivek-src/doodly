"use client";

import { useRouter } from "next/navigation";
import { savePlayerName, saveRoomCode, saveRoomIntent } from "../_lib/room-session";
import { EnterRoomForm } from "./enter-room-form";

export function EnterRoomFlow() {
  const router = useRouter();

  return (
    <EnterRoomForm
      onPlay={(name) => {
        savePlayerName(name);
        saveRoomIntent("play");
        router.push("/room");
      }}
      onCreate={(name) => {
        savePlayerName(name);
        saveRoomIntent("create");
        router.push("/room");
      }}
      onJoin={(name, roomCode) => {
        savePlayerName(name);
        saveRoomIntent("join");
        saveRoomCode(roomCode);
        router.push(`/room/${roomCode}`);
      }}
    />
  );
}
