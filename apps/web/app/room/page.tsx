import type { Metadata } from "next";
import { Suspense } from "react";
import { RoomClient } from "../_components/room-client";
import { JsonLd } from "../_components/json-ld";
import {
  roomDescription,
  roomOpenGraph,
  roomJsonLd,
  roomTitle,
  roomTwitter,
} from "../_lib/schema";

export const metadata: Metadata = {
  title: roomTitle,
  description: roomDescription,
  alternates: {
    canonical: "/room",
  },
  openGraph: roomOpenGraph,
  twitter: roomTwitter,
  robots: "noindex, follow",
};

export default function RoomPage() {
  return (
    <>
      <JsonLd data={roomJsonLd} />
      <Suspense fallback={null}>
        <RoomClient />
      </Suspense>
    </>
  );
}
