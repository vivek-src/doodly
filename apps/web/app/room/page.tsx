import type { Metadata } from "next";
import { RoomWindow } from "../_components/room-window";

export const metadata: Metadata = {
  title: "Room | Doodly",
};

export default function RoomPage() {
  return <RoomWindow roomCode="7K2P" />;
}
