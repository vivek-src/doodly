"use client";

import { useEffect, useRef, useState } from "react";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

type Tool = "pen" | "eraser";
type Point = { x: number; y: number };
type Stroke = {
  points: Point[];
  mid: Point | null;
  tool: Tool;
  color: string;
  size: number;
};

const COLORS = [
  { name: "Ink", value: "#102a23", check: "#ffffff" },
  { name: "Teal", value: "#0d7a6f", check: "#ffffff" },
  { name: "Tangerine", value: "#ff7a2f", check: "#102a23" },
  { name: "Sunshine", value: "#ffe066", check: "#102a23" },
] as const;

const SIZES = [
  { name: "Fine", value: 3, dot: 5 },
  { name: "Medium", value: 6, dot: 9 },
  { name: "Bold", value: 12, dot: 15 },
] as const;

const USERS = [
  { initial: "B", name: "Bob Ross", points: 120, tone: "bg-highlight text-ink" },
  { initial: "S", name: "Squint", points: 95, tone: "bg-accent text-ink" },
  { initial: "M", name: "Muse", points: 70, tone: "bg-primary text-on-primary" },
] as const;

const ERASER_SCALE = 3;

const TOOL_BUTTON =
  "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-ink px-3 font-display text-xs font-bold text-ink transition-colors duration-150";
const TOOL_ACTIVE = "bg-highlight shadow-[2px_2px_0_0_var(--ink)]";
const TOOL_IDLE = "bg-card hover:bg-paper-deep";

const ACTION_BUTTON =
  "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border-2 border-ink bg-card px-3 font-display text-xs font-bold text-ink transition-colors duration-150 hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-card";

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function PenIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
      <path
        d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function EraserIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
      <path
        d="M4.8 15.2 13.1 7a1.9 1.9 0 0 1 2.7 0l3.2 3.2a1.9 1.9 0 0 1 0 2.7L12.4 19.5H8.6l-3.8-4.3Z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.2 10.8 15 16.5M9.5 19.5H20"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
      <path
        d="M9 14 4 9l5-5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
      <path
        d="M4.5 7h15M9.5 7V4.5h5V7M6.8 7l.8 12.5h8.8L17.2 7M10.2 10.8v5.2M13.8 10.8v5.2"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" aria-hidden="true">
      <circle cx="9" cy="8" r="3.2" stroke="currentColor" strokeWidth="2.2" />
      <path
        d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M15.5 5.2a3.1 3.1 0 0 1 0 5.6M17.2 14.6c2 .5 3.2 2 3.6 4.4"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckIcon({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.5 6.5 11.5 12.5 4.5"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RoomWindow({ roomCode }: { roomCode: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(COLORS[0].value);
  const [size, setSize] = useState<number>(SIZES[1].value);
  const [canUndo, setCanUndo] = useState(false);

  const settingsRef = useRef({ tool, color, size });
  useEffect(() => {
    settingsRef.current = { tool, color, size };
  }, [tool, color, size]);

  const engineRef = useRef<{ undo: () => void; clear: () => void } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const strokes: Stroke[] = [];
    let active: Stroke | null = null;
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
      for (const stroke of strokes) {
        drawStroke(stroke);
      }
      ctx.globalCompositeOperation = "source-over";
    };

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
        x: (event.clientX - rect.left) / Math.max(1, rect.width),
        y: (event.clientY - rect.top) / Math.max(1, rect.height),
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

    const handlePointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || active) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      event.preventDefault();

      const { tool: nextTool, color: nextColor, size: nextSize } = settingsRef.current;
      const point = pointFromEvent(event);
      const stroke: Stroke = {
        points: [point],
        mid: null,
        tool: nextTool,
        color: nextColor,
        size: nextSize,
      };

      strokes.push(stroke);
      active = stroke;
      activePointer = event.pointerId;

      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic or already-released pointers cannot be captured.
      }

      setCanUndo(true);
      drawDot(stroke, point);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!active || event.pointerId !== activePointer) return;

      event.preventDefault();

      const coalesced =
        typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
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
    };

    const undo = () => {
      if (strokes.length === 0) return;
      releaseActive();
      strokes.pop();
      redraw();
      setCanUndo(strokes.length > 0);
    };

    const clear = () => {
      releaseActive();
      strokes.length = 0;
      redraw();
      setCanUndo(false);
    };

    engineRef.current = { undo, clear };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", finishStroke);
    canvas.addEventListener("pointercancel", finishStroke);
    canvas.addEventListener("lostpointercapture", finishStroke);

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return () => {
      engineRef.current = null;
      observer.disconnect();
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", finishStroke);
      canvas.removeEventListener("pointercancel", finishStroke);
      canvas.removeEventListener("lostpointercapture", finishStroke);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        engineRef.current?.undo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const undo = () => engineRef.current?.undo();
  const clear = () => engineRef.current?.clear();

  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <div aria-hidden="true" className="paper-grid pointer-events-none fixed inset-0 -z-10" />

      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-10">
        <SiteHeader compact />

        <section
          aria-label={`Room ${roomCode} drawing window`}
          className="mx-auto my-5 flex h-[calc(100dvh-88px)] min-h-[480px] w-full max-w-5xl flex-none flex-col rounded-[28px] border-2 border-ink bg-card p-3 shadow-[8px_8px_0_0_var(--ink)] sm:my-6 sm:h-auto sm:flex-1 sm:p-4 lg:my-7"
        >
          <div className="flex items-center justify-between gap-3 px-1 pb-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="size-3.5 rounded-full border-2 border-ink bg-accent" />
              <span className="size-3.5 rounded-full border-2 border-ink bg-highlight" />
              <span className="size-3.5 rounded-full border-2 border-ink bg-primary" />
            </div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-ink-soft">
              Room {roomCode}
            </p>
            <span className="w-[54px]" aria-hidden="true" />
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2.5 pb-3 lg:gap-x-4">
            <div className="flex items-center gap-2" role="group" aria-label="Drawing tool">
              <button
                type="button"
                aria-pressed={tool === "pen"}
                onClick={() => setTool("pen")}
                className={`${TOOL_BUTTON} ${tool === "pen" ? TOOL_ACTIVE : TOOL_IDLE}`}
              >
                <PenIcon />
                Pen
              </button>
              <button
                type="button"
                aria-pressed={tool === "eraser"}
                onClick={() => setTool("eraser")}
                className={`${TOOL_BUTTON} ${tool === "eraser" ? TOOL_ACTIVE : TOOL_IDLE}`}
              >
                <EraserIcon />
                Eraser
              </button>
            </div>

            <div className="flex items-center gap-0.5" role="group" aria-label="Colour">
              {COLORS.map((option) => {
                const selected = color === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={`${option.name} colour`}
                    aria-pressed={selected}
                    title={option.name}
                    onClick={() => {
                      setColor(option.value);
                      setTool("pen");
                    }}
                    className="grid size-9 cursor-pointer place-items-center rounded-full transition-colors duration-150 hover:bg-paper-deep"
                  >
                    <span
                      className={`grid size-7 place-items-center rounded-full border-2 border-ink ${
                        selected ? "ring-2 ring-ink ring-offset-2 ring-offset-card" : ""
                      }`}
                      style={{ backgroundColor: option.value }}
                    >
                      {selected ? <CheckIcon color={option.check} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2" role="group" aria-label="Stroke size">
              {SIZES.map((option) => {
                const selected = size === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={`${option.name} stroke`}
                    aria-pressed={selected}
                    title={option.name}
                    onClick={() => setSize(option.value)}
                    className={`grid size-10 cursor-pointer place-items-center rounded-xl border-2 border-ink transition-colors duration-150 ${
                      selected ? TOOL_ACTIVE : TOOL_IDLE
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="rounded-full bg-ink"
                      style={{ width: option.dot, height: option.dot }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={undo}
                disabled={!canUndo}
                title="Undo (Ctrl/⌘ Z)"
                className={ACTION_BUTTON}
              >
                <UndoIcon />
                Undo
              </button>
              <button
                type="button"
                onClick={clear}
                disabled={!canUndo}
                className={`${ACTION_BUTTON} enabled:hover:bg-accent enabled:hover:text-ink`}
              >
                <TrashIcon />
                Clear
              </button>
            </div>
          </div>

          {/* Body: users live inside the window on the left; a future chat
              column can take the right side without reworking the layout. */}
          <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:gap-4">
            <aside
              aria-label="Users and points"
              className="flex shrink-0 flex-row flex-wrap items-center gap-2 lg:w-44 lg:flex-col lg:items-stretch lg:content-start"
            >
              <p className="flex items-center gap-1.5 px-1 font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-ink-soft">
                <UsersIcon />
                Doodlers
              </p>
              <ul className="flex flex-row flex-wrap gap-2 lg:flex-col lg:content-start">
                {USERS.map((user) => (
                  <li
                    key={user.name}
                    className="flex items-center justify-between gap-2 rounded-full border-2 border-ink bg-paper py-1 pl-1 pr-2.5"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-full border-2 border-ink font-display text-xs font-extrabold ${user.tone}`}
                      >
                        {user.initial}
                      </span>
                      <span className="truncate font-display text-xs font-bold">{user.name}</span>
                    </span>
                    <span className="shrink-0 font-display text-sm font-extrabold tabular-nums">
                      {user.points}
                      <span className="ml-1 font-mono text-[10px] font-medium uppercase tracking-wider text-ink-soft">
                        pts
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </aside>

            <div className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border-2 border-ink bg-white">
              <div aria-hidden="true" className="canvas-grid pointer-events-none absolute inset-0" />
              <canvas
                ref={canvasRef}
                aria-label="Drawing canvas"
                className={`absolute inset-0 block h-full w-full touch-none select-none ${
                  tool === "eraser" ? "cursor-cell" : "cursor-crosshair"
                }`}
              />
            </div>
          </div>
        </section>

        <SiteFooter />
      </div>
    </main>
  );
}
