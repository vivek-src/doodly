import type { Metadata } from "next";
import { RoomWindow } from "../../_components/room-window";

export const metadata: Metadata = {
  title: "Room | Doodly",
};

// The room code comes from request params, so this route renders per request.
export const instant = false;

function formatRoomCode(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase();
  return cleaned || "7K2P";
}

export default async function RoomCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <RoomWindow roomCode={formatRoomCode(code)} />;
}
