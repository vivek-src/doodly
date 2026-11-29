import type { Metadata } from "next";
import { RoomClient } from "../../_components/room-client";

export const metadata: Metadata = {
  title: "Room | Doodly",
};

// The room code comes from request params, so this route renders per request.
export const instant = false;

function formatRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase();
}

export default async function RoomCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = formatRoomCode(code);

  return <RoomClient roomCode={roomCode || undefined} />;
}
