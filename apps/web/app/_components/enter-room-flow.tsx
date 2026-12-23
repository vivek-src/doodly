"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { roomCodeSchema } from "@doodly/shared";
import {
  savePlayerName,
  saveRoomCode,
  saveRoomIntent,
} from "../_lib/room-session";
import { useGameSocketContext } from "./game-socket-provider";
import { EnterRoomForm, type RoomMode } from "./enter-room-form";

type JoinRequest = {
  mode: RoomMode;
  name: string;
  roomCode?: string;
};

function normalizeRoomCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

export function EnterRoomFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { state, actions } = useGameSocketContext();
  const sentRef = useRef(false);
  const [pending, setPending] = useState<JoinRequest | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const queryRoom = normalizeRoomCode(searchParams.get("room") ?? "");
  const inviteRoomCode = roomCodeSchema.safeParse(queryRoom).success
    ? queryRoom
    : "";

  const activeRoomCode = state.room?.roomCode ?? null;

  useEffect(() => {
    if (!activeRoomCode) {
      return;
    }

    saveRoomCode(activeRoomCode);
    router.push(`/room?code=${encodeURIComponent(activeRoomCode)}`);
  }, [activeRoomCode, router]);

  useEffect(() => {
    if (
      !pending ||
      sentRef.current ||
      state.status !== "connected" ||
      state.error
    ) {
      return;
    }

    let sent = false;

    if (pending.mode === "play") {
      sent = actions.quickJoin(pending.name);
    } else if (pending.mode === "create") {
      sent = actions.createRoom(pending.name, true);
    } else if (pending.roomCode) {
      sent = actions.joinRoom(pending.roomCode, pending.name);
    }

    if (sent) {
      sentRef.current = true;
    }
  }, [actions, pending, state.error, state.status]);

  const connectionFailure =
    state.status === "error" ? state.connectionError : null;
  const serverError = pending
    ? state.error?.message ?? connectionFailure ?? localError
    : null;
  const isPending = pending !== null && serverError === null;

  function startRequest(request: JoinRequest) {
    savePlayerName(request.name);
    saveRoomIntent(request.mode);

    if (request.mode === "join" && request.roomCode) {
      saveRoomCode(request.roomCode);
    }

    actions.dismissError();
    setLocalError(null);
    sentRef.current = false;
    setPending(request);
    actions.connect();
  }

  function clearErrors() {
    actions.dismissError();
    setLocalError(null);
    setPending(null);
    sentRef.current = false;
  }

  return (
    <EnterRoomForm
      key={inviteRoomCode || "home"}
      initialMode={inviteRoomCode ? "join" : "play"}
      initialRoomCode={inviteRoomCode}
      pending={isPending}
      serverError={serverError}
      onClearServerError={clearErrors}
      onPlay={(name) => startRequest({ mode: "play", name })}
      onCreate={(name) => startRequest({ mode: "create", name })}
      onJoin={(name, roomCode) =>
        startRequest({ mode: "join", name, roomCode })
      }
    />
  );
}
