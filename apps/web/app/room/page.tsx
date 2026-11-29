import type { Metadata } from "next";
import { RoomClient } from "../_components/room-client";

export const metadata: Metadata = {
  title: "Room | Doodly",
};

export default function RoomPage() {
  return <RoomClient />;
}
