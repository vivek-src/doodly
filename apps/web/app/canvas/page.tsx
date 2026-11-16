import type { Metadata } from "next";
import { DrawCanvas } from "../_components/draw-canvas";

export const metadata: Metadata = {
  title: "Canvas | Doodly",
};

export default function CanvasPage() {
  return <DrawCanvas />;
}
