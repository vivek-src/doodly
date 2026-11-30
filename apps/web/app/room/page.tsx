import type { Metadata } from "next";
import { Suspense } from "react";
import { RoomClient } from "../_components/room-client";

export const metadata: Metadata = {
  title: "Room | Doodly",
};

export default function RoomPage() {
  return (
    <Suspense fallback={null}>
      <RoomClient />
    </Suspense>
  );
}
