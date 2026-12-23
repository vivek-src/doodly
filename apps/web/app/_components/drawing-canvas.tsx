"use client";

import { useEffect, useRef } from "react";
import type { Point, Stroke, StrokeEntry, Tool } from "@doodly/shared";

const ERASER_SCALE = 3;

type DrawingCanvasProps = {
  strokes: StrokeEntry[];
  canDraw: boolean;
  tool: Tool;
  color: string;
  size: number;
  onStroke: (stroke: Stroke) => boolean;
};

type ActiveStroke = Stroke & {
  mid: Point | null;
};

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function createStrokeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `stroke-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function DrawingCanvas({
  strokes,
  canDraw,
  tool,
  color,
  size,
  onStroke,
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef(strokes);
  const canDrawRef = useRef(canDraw);
  const settingsRef = useRef({ tool, color, size });
  const onStrokeRef = useRef(onStroke);
  const redrawRef = useRef<() => void>(() => {});
  const cancelActiveRef = useRef<() => void>(() => {});

  useEffect(() => {
    strokesRef.current = strokes;
    redrawRef.current();
  }, [strokes]);

  useEffect(() => {
    canDrawRef.current = canDraw;

    if (!canDraw) {
      cancelActiveRef.current();
    }
  }, [canDraw]);

  useEffect(() => {
    settingsRef.current = { tool, color, size };
  }, [tool, color, size]);

  useEffect(() => {
    onStrokeRef.current = onStroke;
  }, [onStroke]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let active: ActiveStroke | null = null;
    let activePointer: number | null = null;
    let view = { w: 1, h: 1, dpr: 1 };

    const toX = (point: Point) => point.x * view.w;
    const toY = (point: Point) => point.y * view.h;

    const strokeWidth = (stroke: Stroke) =>
      stroke.tool === "eraser" ? stroke.size * ERASER_SCALE : stroke.size;

    const applyStrokeStyle = (stroke: Stroke) => {
      ctx.globalCompositeOperation =
        stroke.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = strokeWidth(stroke);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    };

    const drawDot = (stroke: Stroke, point: Point) => {
      applyStrokeStyle(stroke);
      ctx.beginPath();
      ctx.arc(toX(point), toY(point), strokeWidth(stroke) / 2, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawStroke = (stroke: Stroke) => {
      const { points } = stroke;
      if (points.length === 0) return;

      if (points.length === 1) {
        drawDot(stroke, points[0]);
        return;
      }

      applyStrokeStyle(stroke);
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
      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, view.w, view.h);

      for (const entry of strokesRef.current) {
        drawStroke(entry.stroke);
      }

      if (active) {
        drawStroke(active);
      }

      ctx.globalCompositeOperation = "source-over";
    };

    redrawRef.current = redraw;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      view = {
        w: Math.max(1, rect.width),
        h: Math.max(1, rect.height),
        dpr,
      };
      canvas.width = Math.max(1, Math.round(view.w * dpr));
      canvas.height = Math.max(1, Math.round(view.h * dpr));
      redraw();
    };

    const pointFromEvent = (event: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.min(
          1,
          Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)),
        ),
        y: Math.min(
          1,
          Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height)),
        ),
      };
    };

    const releaseActive = () => {
      const pointerId = activePointer;
      active = null;
      activePointer = null;

      if (pointerId !== null) {
        try {
          if (canvas.hasPointerCapture(pointerId)) {
            canvas.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore pointers that were already released.
        }
      }
    };

    const cancelActive = () => {
      if (!active && activePointer === null) {
        return;
      }

      releaseActive();
      redraw();
    };

    cancelActiveRef.current = cancelActive;

    const handlePointerDown = (event: PointerEvent) => {
      if (!canDrawRef.current || !event.isPrimary || active) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      event.preventDefault();

      const {
        tool: nextTool,
        color: nextColor,
        size: nextSize,
      } = settingsRef.current;
      const point = pointFromEvent(event);
      const stroke: ActiveStroke = {
        id: createStrokeId(),
        points: [point],
        mid: null,
        tool: nextTool,
        color: nextColor,
        size: nextSize,
      };

      active = stroke;
      activePointer = event.pointerId;

      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured.
      }

      drawDot(stroke, point);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!active || event.pointerId !== activePointer) return;

      event.preventDefault();

      const coalesced =
        typeof event.getCoalescedEvents === "function"
          ? event.getCoalescedEvents()
          : [];
      const samples = coalesced.length > 0 ? coalesced : [event];

      applyStrokeStyle(active);

      for (const sample of samples) {
        const points = active.points;
        const prev = points[points.length - 1];
        const next = pointFromEvent(sample);
        const dx = (next.x - prev.x) * view.w;
        const dy = (next.y - prev.y) * view.h;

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
        applyStrokeStyle(stroke);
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

      const completed: Stroke = {
        id: stroke.id,
        points: stroke.points,
        tool: stroke.tool,
        color: stroke.color,
        size: stroke.size,
      };
      const accepted = onStrokeRef.current(completed);

      if (!accepted) {
        redraw();
      }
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
      redrawRef.current = () => {};
      cancelActiveRef.current = () => {};
      observer.disconnect();
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", finishStroke);
      canvas.removeEventListener("pointercancel", finishStroke);
      canvas.removeEventListener("lostpointercapture", finishStroke);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Drawing canvas"
      className={`absolute inset-0 block h-full w-full touch-none select-none ${
        canDraw ? (tool === "eraser" ? "cursor-cell" : "cursor-crosshair") : "cursor-default"
      }`}
    />
  );
}
