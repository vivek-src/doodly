"use client";

import { useEffect, useRef } from "react";

type Point = { x: number; y: number };
type Stroke = { points: Point[]; mid: Point | null };

const INK = "#102a23";
const LINE_WIDTH = 4;

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function DrawCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const strokes: Stroke[] = [];
    let active: Stroke | null = null;
    let activePointer: number | null = null;
    let size = { w: 1, h: 1, dpr: 1 };

    const toX = (point: Point) => point.x * size.w;
    const toY = (point: Point) => point.y * size.h;

    const applyStrokeStyle = () => {
      ctx.strokeStyle = INK;
      ctx.fillStyle = INK;
      ctx.lineWidth = LINE_WIDTH;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    };

    const drawDot = (point: Point) => {
      applyStrokeStyle();
      ctx.beginPath();
      ctx.arc(toX(point), toY(point), LINE_WIDTH / 2, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawStroke = (stroke: Stroke) => {
      const { points } = stroke;
      if (points.length === 0) return;

      applyStrokeStyle();

      if (points.length === 1) {
        drawDot(points[0]);
        return;
      }

      ctx.beginPath();
      ctx.moveTo(toX(points[0]), toY(points[0]));

      for (let i = 1; i < points.length - 1; i += 1) {
        const mid = midpoint(points[i], points[i + 1]);
        ctx.quadraticCurveTo(toX(points[i]), toY(points[i]), toX(mid), toY(mid));
      }

      const last = points[points.length - 1];
      ctx.lineTo(toX(last), toY(last));
      ctx.stroke();
    };

    const redraw = () => {
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      for (const stroke of strokes) {
        drawStroke(stroke);
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      size = {
        w: Math.max(1, rect.width),
        h: Math.max(1, rect.height),
        dpr,
      };
      canvas.width = Math.max(1, Math.round(size.w * dpr));
      canvas.height = Math.max(1, Math.round(size.h * dpr));
      redraw();
    };

    const pointFromEvent = (event: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / Math.max(1, rect.width),
        y: (event.clientY - rect.top) / Math.max(1, rect.height),
      };
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || active) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      event.preventDefault();

      const point = pointFromEvent(event);
      const stroke: Stroke = { points: [point], mid: null };
      strokes.push(stroke);
      active = stroke;
      activePointer = event.pointerId;

      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured.
      }

      drawDot(point);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!active || event.pointerId !== activePointer) return;

      event.preventDefault();

      const coalesced =
        typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      const samples = coalesced.length > 0 ? coalesced : [event];

      applyStrokeStyle();

      for (const sample of samples) {
        const points = active.points;
        const prev = points[points.length - 1];
        const next = pointFromEvent(sample);
        const dx = (next.x - prev.x) * size.w;
        const dy = (next.y - prev.y) * size.h;

        if (dx * dx + dy * dy < 0.25) continue;

        points.push(next);
        const count = points.length;

        if (count === 2) {
          const mid = midpoint(points[0], points[1]);
          ctx.beginPath();
          ctx.moveTo(toX(points[0]), toY(points[0]));
          ctx.lineTo(toX(mid), toY(mid));
          ctx.stroke();
          active.mid = mid;
        } else {
          const control = points[count - 2];
          const mid = midpoint(control, points[count - 1]);
          const from = active.mid ?? points[count - 3];
          ctx.beginPath();
          ctx.moveTo(toX(from), toY(from));
          ctx.quadraticCurveTo(toX(control), toY(control), toX(mid), toY(mid));
          ctx.stroke();
          active.mid = mid;
        }
      }
    };

    const finishStroke = (event: PointerEvent) => {
      if (!active || event.pointerId !== activePointer) return;

      const stroke = active;
      const points = stroke.points;

      if (points.length >= 2) {
        const last = points[points.length - 1];
        const from = stroke.mid ?? midpoint(points[points.length - 2], last);
        applyStrokeStyle();
        ctx.beginPath();
        ctx.moveTo(toX(from), toY(from));
        ctx.quadraticCurveTo(toX(last), toY(last), toX(last), toY(last));
        ctx.stroke();
      }

      try {
        if (canvas.hasPointerCapture(event.pointerId)) {
          canvas.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore pointers that were already released.
      }

      active = null;
      activePointer = null;
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", finishStroke);
    canvas.addEventListener("pointercancel", finishStroke);
    canvas.addEventListener("lostpointercapture", finishStroke);

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return () => {
      observer.disconnect();
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", finishStroke);
      canvas.removeEventListener("pointercancel", finishStroke);
      canvas.removeEventListener("lostpointercapture", finishStroke);
    };
  }, []);

  return (
    <main className="fixed inset-0 bg-white">
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className="block h-full w-full cursor-crosshair touch-none select-none"
      />
    </main>
  );
}
