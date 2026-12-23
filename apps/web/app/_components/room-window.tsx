"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  MAX_CHAT_MESSAGE_LENGTH,
  type ErrorCode,
  type GameOver,
  type GuessResult,
  type Player,
  type RoomSnapshot,
  type RoundSummary,
  type Stroke,
  type Tool,
} from "@doodly/shared";
import type { ConnectionStatus } from "../_hooks/useGameSocket";
import { DrawingCanvas } from "./drawing-canvas";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

const COLORS = [
  { name: "Midnight", value: "#023047", check: "#ffffff" },
  { name: "Ocean", value: "#219ebc", check: "#023047" },
  { name: "Tangerine", value: "#fb8500", check: "#023047" },
  { name: "Mango", value: "#ffb703", check: "#023047" },
] as const;

const SIZES = [
  { name: "Fine", value: 3, dot: 5 },
  { name: "Medium", value: 6, dot: 9 },
  { name: "Bold", value: 12, dot: 15 },
] as const;

const PLAYER_TONES = [
  "bg-highlight text-ink",
  "bg-accent text-ink",
  "bg-primary text-on-primary",
] as const;

const TOOL_BUTTON =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-xl border-2 border-ink font-display text-xs font-bold text-ink transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 sm:h-10 sm:w-auto sm:gap-1.5 sm:px-3";
const TOOL_ACTIVE = "bg-highlight shadow-[2px_2px_0_0_var(--ink)]";
const TOOL_IDLE = "bg-card hover:bg-paper-deep";

const ACTION_BUTTON =
  "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border-2 border-ink bg-card font-display text-xs font-bold text-ink transition-colors duration-150 hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-card sm:h-10 sm:w-auto sm:gap-1.5 sm:px-3";

const OVERLAY_BUTTON =
  "cursor-pointer rounded-xl border-2 border-ink bg-primary px-4 py-2 font-display text-sm font-bold text-on-primary shadow-[3px_3px_0_0_var(--ink)] transition-colors duration-150 enabled:hover:bg-accent enabled:hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none";

export type RoomWindowError = {
  code: ErrorCode;
  message: string;
};

export type RoomWindowProps = {
  routeRoomCode?: string;
  status: ConnectionStatus;
  connectionError: string | null;
  snapshot: RoomSnapshot | null;
  wordChoices: string[] | null;
  drawerWord: string | null;
  roundSummary: RoundSummary | null;
  gameOver: GameOver | null;
  error: RoomWindowError | null;
  onDismissError: () => void;
  onStartGame: () => boolean;
  onPickWord: (word: string) => boolean;
  onPlayAgain: () => boolean;
  onSendGuess: (text: string) => boolean;
  onStroke: (stroke: Stroke) => boolean;
  onUndo: () => boolean;
  onClear: () => boolean;
  onLeave: () => void;
};

function playerToneClass(index: number): string {
  if (index < 0) {
    return PLAYER_TONES[0];
  }

  return PLAYER_TONES[index % PLAYER_TONES.length] ?? PLAYER_TONES[0];
}

function initialFor(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

function phaseLabel(phase: RoomSnapshot["phase"]): string {
  switch (phase) {
    case "lobby":
      return "Lobby";
    case "choosing":
      return "Choosing";
    case "drawing":
      return "Drawing";
    case "round_summary":
      return "Round summary";
    case "game_over":
      return "Game over";
  }
}

function formatTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

type ChatEntry = {
  id: string;
  author: string;
  initial: string;
  tone: string;
  text: string;
  kind: "chat" | "correct" | "close";
};

function toChatEntry(
  result: GuessResult,
  players: Player[],
  you: string | null,
): ChatEntry {
  const playerIndex = players.findIndex(
    (player) => player.id === result.playerId,
  );
  const author = result.playerId === you ? "You" : result.playerName;
  const initial = initialFor(result.playerName);
  const tone = playerToneClass(playerIndex);

  if (result.outcome === "wrong") {
    return {
      id: result.id,
      author,
      initial,
      tone,
      text: result.guess,
      kind: "chat",
    };
  }

  if (result.outcome === "correct") {
    return {
      id: result.id,
      author,
      initial,
      tone,
      text: `guessed the word! +${result.pointsAwarded}`,
      kind: "correct",
    };
  }

  return {
    id: result.id,
    author: "Hint",
    initial: "!",
    tone: "bg-highlight text-ink",
    text: result.message,
    kind: "close",
  };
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
    <svg viewBox="0 0 16 16" className="size-2.5 sm:size-3.5" fill="none" aria-hidden="true">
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

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" aria-hidden="true">
      <path
        d="M6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5v-7A2.5 2.5 0 0 1 6.5 4Z"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
      <path
        d="M20.5 3.5 3.5 10.2l6.6 2.7 2.7 6.6 7.7-16ZM10.1 12.9l4.4-4.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RoomWindow({
  routeRoomCode,
  status,
  connectionError,
  snapshot,
  wordChoices,
  drawerWord,
  roundSummary,
  gameOver,
  error,
  onDismissError,
  onStartGame,
  onPickWord,
  onPlayAgain,
  onSendGuess,
  onStroke,
  onUndo,
  onClear,
  onLeave,
}: RoomWindowProps) {
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(COLORS[0].value);
  const [size, setSize] = useState<number>(SIZES[1].value);
  const [draft, setDraft] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const chatListRef = useRef<HTMLUListElement>(null);

  const room = snapshot;
  const you = room?.you ?? null;
  const players = room?.players ?? [];
  const messages = (room?.chat ?? []).map((result) =>
    toChatEntry(result, players, you),
  );
  const strokes = room?.strokes ?? [];
  const roomCode = room?.roomCode ?? routeRoomCode ?? "····";
  const phase = room?.phase ?? "lobby";
  const isDrawer =
    room !== null && room.drawerId !== null && room.drawerId === room.you;
  const isHost = room !== null && room.hostId === room.you;
  const connected = status === "connected";
  const canDraw = connected && room !== null && phase === "drawing" && isDrawer;
  const hasStrokes = strokes.length > 0;
  const canUndo = canDraw && hasStrokes;
  const phaseEndsAt = room?.phaseEndsAt ?? null;
  const connectedCount = players.filter((player) => player.isConnected).length;
  const secondsLeft =
    phaseEndsAt !== null && now !== null
      ? Math.max(0, Math.ceil((phaseEndsAt - now) / 1000))
      : null;
  const choices = wordChoices ?? room?.wordChoices ?? null;
  const activeDrawerWord = drawerWord ?? room?.drawerWord ?? null;
  const drawerName = players.find((player) => player.id === room?.drawerId)?.name;
  const winnerName = gameOver?.winnerId
    ? players.find((player) => player.id === gameOver.winnerId)?.name ??
      gameOver.finalScores.find((score) => score.playerId === gameOver.winnerId)
        ?.name
    : null;
  const showOverlay =
    !connected || room === null || phase !== "drawing";
  const chatDisabled = !connected || room === null;

  useEffect(() => {
    const list = chatListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    if (phaseEndsAt === null) {
      return;
    }

    let cancelled = false;
    const tick = () => {
      if (!cancelled) {
        setNow(Date.now());
      }
    };
    const start = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 500);

    return () => {
      cancelled = true;
      window.clearTimeout(start);
      window.clearInterval(id);
    };
  }, [phaseEndsAt]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!canDraw) return;

      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        onUndo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canDraw, onUndo]);

  const sendMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || chatDisabled) return;

    if (onSendGuess(text)) {
      setDraft("");
    }
  };

  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <h1 className="sr-only">Doodly room {roomCode}</h1>
      <div aria-hidden="true" className="paper-grid pointer-events-none fixed inset-0 -z-10" />

      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-10">
        <SiteHeader compact onLogoClick={onLeave} />

        <section
          aria-label={`Room ${roomCode} drawing window`}
          className="mx-auto my-5 flex w-full max-w-5xl flex-none flex-col rounded-[28px] border-2 border-ink bg-card p-2 shadow-[8px_8px_0_0_var(--ink)] sm:my-6 sm:min-h-0 sm:flex-1 sm:p-4 lg:my-7"
        >
          <div className="flex items-center justify-between gap-3 px-1 pb-2 sm:pb-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="size-3.5 rounded-full border-2 border-ink bg-accent" />
              <span className="size-3.5 rounded-full border-2 border-ink bg-highlight" />
              <span className="size-3.5 rounded-full border-2 border-ink bg-primary" />
            </div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-ink-soft">
              Room {roomCode}
            </p>
            <div className="flex items-center gap-1 sm:hidden">
              <button
                type="button"
                aria-label="Undo"
                onClick={() => onUndo()}
                disabled={!canUndo}
                title="Undo (Ctrl/⌘ Z)"
                className="grid size-7 cursor-pointer place-items-center rounded-lg border-2 border-ink bg-card text-ink transition-colors duration-150 hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-card"
              >
                <UndoIcon />
              </button>
              <button
                type="button"
                aria-label="Clear"
                onClick={() => onClear()}
                disabled={!canUndo}
                title="Clear canvas"
                className="grid size-7 cursor-pointer place-items-center rounded-lg border-2 border-ink bg-card text-ink transition-colors duration-150 enabled:hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-card"
              >
                <TrashIcon />
              </button>
            </div>
            <span className="hidden w-[54px] sm:block" aria-hidden="true" />
          </div>

          {error ? (
            <div
              role="alert"
              className="mb-2 flex items-start justify-between gap-2 rounded-xl border-2 border-ink bg-accent px-3 py-2 font-display text-xs font-bold text-ink sm:mb-3"
            >
              <span className="min-w-0 break-words">
                <span className="mr-1.5 rounded bg-card px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider">
                  {error.code}
                </span>
                {error.message}
              </span>
              <button
                type="button"
                onClick={onDismissError}
                className="shrink-0 cursor-pointer rounded-md border-2 border-ink bg-card px-2 py-0.5 text-[10px] transition-colors hover:bg-paper-deep"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1 pb-2 sm:justify-start sm:gap-x-2.5 sm:gap-y-2.5 sm:pb-3 lg:gap-x-4">
            <div className="flex items-center gap-1 sm:gap-2" role="group" aria-label="Drawing tool">
              <button
                type="button"
                aria-pressed={tool === "pen"}
                onClick={() => setTool("pen")}
                disabled={!canDraw}
                className={`${TOOL_BUTTON} ${tool === "pen" ? TOOL_ACTIVE : TOOL_IDLE}`}
              >
                <PenIcon />
                <span className="sr-only sm:not-sr-only">Pen</span>
              </button>
              <button
                type="button"
                aria-pressed={tool === "eraser"}
                onClick={() => setTool("eraser")}
                disabled={!canDraw}
                className={`${TOOL_BUTTON} ${tool === "eraser" ? TOOL_ACTIVE : TOOL_IDLE}`}
              >
                <EraserIcon />
                <span className="sr-only sm:not-sr-only">Eraser</span>
              </button>
            </div>

            <div className="flex items-center sm:gap-0.5" role="group" aria-label="Colour">
              {COLORS.map((option) => {
                const selected = color === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={`${option.name} colour`}
                    aria-pressed={selected}
                    title={option.name}
                    disabled={!canDraw}
                    onClick={() => {
                      setColor(option.value);
                      setTool("pen");
                    }}
                    className="grid size-6 cursor-pointer place-items-center rounded-full transition-colors duration-150 hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent sm:size-9"
                  >
                    <span
                      className={`grid size-4 place-items-center rounded-full border-2 border-ink sm:size-7 ${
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

            <div className="flex items-center gap-0.5 sm:gap-2" role="group" aria-label="Stroke size">
              {SIZES.map((option) => {
                const selected = size === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={`${option.name} stroke`}
                    aria-pressed={selected}
                    title={option.name}
                    disabled={!canDraw}
                    onClick={() => setSize(option.value)}
                    className={`grid size-6 cursor-pointer place-items-center rounded-xl border-2 border-ink transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 sm:size-10 ${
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

            <div className="ml-auto hidden items-center gap-2 sm:flex">
              <button
                type="button"
                onClick={() => onUndo()}
                disabled={!canUndo}
                title="Undo (Ctrl/⌘ Z)"
                className={ACTION_BUTTON}
              >
                <UndoIcon />
                <span className="sr-only sm:not-sr-only">Undo</span>
              </button>
              <button
                type="button"
                onClick={() => onClear()}
                disabled={!canUndo}
                className={`${ACTION_BUTTON} enabled:hover:bg-accent enabled:hover:text-ink`}
              >
                <TrashIcon />
                <span className="sr-only sm:not-sr-only">Clear</span>
              </button>
            </div>
          </div>

          {/* Body: users on the left, canvas in the middle, chat on the right. */}
          <div className="flex flex-col gap-2 sm:min-h-0 sm:flex-1 lg:flex-row lg:gap-4">
            <aside
              aria-label="Users and points"
              className="flex shrink-0 flex-row flex-wrap items-center gap-1.5 lg:w-44 lg:flex-col lg:items-stretch lg:gap-2 lg:content-start"
            >
              <p className="flex items-center gap-1.5 px-1 font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-ink-soft">
                <UsersIcon />
                Doodlers
              </p>
              <ul className="flex flex-row flex-wrap gap-1.5 lg:flex-col lg:gap-2 lg:content-start">
                {players.map((player, index) => (
                  <li
                    key={player.id}
                    className={`flex items-center justify-between gap-1.5 rounded-full border-2 border-ink bg-paper py-0.5 pl-0.5 pr-1.5 sm:gap-2 sm:py-1 sm:pl-1 sm:pr-2.5 ${
                      player.isConnected ? "" : "opacity-50"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1 sm:gap-1.5">
                      <span
                        className={`grid size-5 shrink-0 place-items-center rounded-full border-2 border-ink font-display text-[10px] font-extrabold sm:size-7 sm:text-xs ${playerToneClass(index)}`}
                      >
                        {initialFor(player.name)}
                      </span>
                      <span className="truncate font-display text-[11px] font-bold sm:text-xs">
                        {player.name}
                        {player.id === you ? " (you)" : ""}
                      </span>
                      {player.id === room?.drawerId ? (
                        <span
                          title="Drawing"
                          aria-label="Drawing"
                          className="shrink-0 text-[10px] text-primary"
                        >
                          ✎
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 font-display text-xs font-extrabold tabular-nums sm:text-sm">
                      {player.score}
                      <span className="ml-1 hidden font-mono text-[10px] font-medium uppercase tracking-wider text-ink-soft sm:inline">
                        pts
                      </span>
                    </span>
                  </li>
                ))}
                {players.length === 0 ? (
                  <li className="font-display text-[11px] font-bold text-ink-soft">
                    Waiting for players…
                  </li>
                ) : null}
              </ul>
            </aside>

            <div className="flex flex-col gap-2 sm:min-h-0 sm:flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-ink bg-paper px-2.5 py-1.5 font-display text-[11px] font-bold text-ink sm:text-xs">
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="rounded-full border-2 border-ink bg-highlight px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em]">
                    {phaseLabel(phase)}
                  </span>
                  {phase === "drawing" ? (
                    <span className="flex min-w-0 flex-1 items-center justify-center">
                      <span className="min-w-0 break-words text-center font-display text-lg font-extrabold leading-tight tracking-wide text-ink sm:text-xl">
                        {isDrawer
                          ? (activeDrawerWord ?? "...")
                          : (room?.wordHint ?? "...")}
                      </span>
                    </span>
                  ) : (
                    <span className="truncate">
                      {phase === "choosing"
                        ? isDrawer
                          ? "Pick a word"
                          : "Drawer is choosing"
                        : phase === "round_summary"
                          ? "Round complete"
                          : phase === "game_over"
                            ? "Final scores"
                            : "Waiting in the lobby"}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {secondsLeft !== null && phase !== "lobby" && phase !== "game_over" ? (
                    <span className="rounded-full border-2 border-ink bg-accent px-2 py-0.5 font-mono text-[10px] tabular-nums">
                      {formatTime(secondsLeft)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={onLeave}
                    className="cursor-pointer rounded-full border-2 border-ink bg-card px-2 py-0.5 font-display text-[10px] font-bold transition-colors hover:bg-paper-deep"
                  >
                    Leave
                  </button>
                </span>
              </div>

              <div className="relative aspect-square w-full overflow-hidden rounded-2xl border-2 border-ink bg-white sm:aspect-auto sm:min-h-0 sm:flex-1">
                <div aria-hidden="true" className="canvas-grid pointer-events-none absolute inset-0" />
                <DrawingCanvas
                  strokes={strokes}
                  canDraw={canDraw}
                  tool={tool}
                  color={color}
                  size={size}
                  onStroke={onStroke}
                />

                {showOverlay ? (
                  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-paper/95 p-4 text-center">
                    {status === "connecting" ||
                    status === "idle" ||
                    status === "reconnecting" ? (
                      <p className="font-display text-sm font-bold text-ink-soft">
                        {status === "reconnecting"
                          ? "Reconnecting to the game server…"
                          : "Connecting to the game server…"}
                      </p>
                    ) : status === "error" || status === "disconnected" ? (
                      <>
                        <p
                          role="alert"
                          className="max-w-sm font-display text-base font-extrabold text-ink"
                        >
                          {connectionError ?? "Connection lost."}
                        </p>
                        <button
                          type="button"
                          onClick={onLeave}
                          className={OVERLAY_BUTTON}
                        >
                          Back to home
                        </button>
                      </>
                    ) : room === null ? (
                      <p className="font-display text-sm font-bold text-ink-soft">
                        Joining room…
                      </p>
                    ) : phase === "lobby" ? (
                      <>
                        <p className="font-display text-lg font-extrabold">
                          Lobby
                        </p>
                        <p className="max-w-xs text-sm leading-relaxed text-ink-soft">
                          {connectedCount < 2
                            ? "Waiting for another doodler to join…"
                            : room.isPrivate
                              ? "Everyone's here. The host can start the game."
                              : "Starting the game…"}
                        </p>
                        {isHost ? (
                          <button
                            type="button"
                            onClick={() => onStartGame()}
                            disabled={connectedCount < 2}
                            className={OVERLAY_BUTTON}
                          >
                            {connectedCount < 2
                              ? "Need one more player"
                              : "Start game"}
                          </button>
                        ) : (
                          <p className="font-display text-xs font-bold text-ink-soft">
                            Waiting for the host to start.
                          </p>
                        )}
                      </>
                    ) : phase === "choosing" ? (
                      isDrawer ? (
                        choices && choices.length > 0 ? (
                          <>
                            <p className="font-display text-lg font-extrabold">
                              Pick a word to draw
                            </p>
                            <div className="grid w-full max-w-md gap-2 sm:grid-cols-3">
                              {choices.map((word) => (
                                <button
                                  key={word}
                                  type="button"
                                  onClick={() => onPickWord(word)}
                                  className="cursor-pointer rounded-xl border-2 border-ink bg-card px-3 py-2.5 font-display text-sm font-bold shadow-[2px_2px_0_0_var(--ink)] transition-colors duration-150 hover:bg-highlight"
                                >
                                  {word}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="font-display text-sm font-bold text-ink-soft">
                            Waiting for word choices…
                          </p>
                        )
                      ) : (
                        <p className="font-display text-sm font-bold text-ink-soft">
                          {drawerName ?? "The drawer"} is choosing a word…
                        </p>
                      )
                    ) : phase === "round_summary" ? (
                      roundSummary ? (
                        <>
                          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-soft">
                            Round {roundSummary.round} ·{" "}
                            {roundSummary.reason === "all_guessed"
                              ? "all guessed"
                              : "time up"}
                          </p>
                          <p className="font-display text-xl font-extrabold">
                            The word was{" "}
                            <span className="text-primary">{roundSummary.word}</span>
                          </p>
                          <ul className="w-full max-w-sm space-y-1 text-left">
                            {roundSummary.results.map((result) => (
                              <li
                                key={result.playerId}
                                className="flex items-center justify-between gap-3 rounded-lg border-2 border-ink bg-card px-3 py-1.5 font-display text-xs font-bold"
                              >
                                <span className="truncate">{result.name}</span>
                                <span className="shrink-0 tabular-nums">
                                  +{result.pointsGained} · {result.totalScore} pts
                                </span>
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <p className="font-display text-sm font-bold text-ink-soft">
                          Round complete!
                        </p>
                      )
                    ) : (
                      <>
                        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-soft">
                          Game over
                        </p>
                        {winnerName ? (
                          <p className="font-display text-xl font-extrabold">
                            {winnerName} wins!
                          </p>
                        ) : null}
                        {gameOver ? (
                          <ol className="w-full max-w-sm space-y-1 text-left">
                            {gameOver.finalScores.map((score) => (
                              <li
                                key={score.playerId}
                                className="flex items-center justify-between gap-3 rounded-lg border-2 border-ink bg-card px-3 py-1.5 font-display text-xs font-bold"
                              >
                                <span className="truncate">
                                  #{score.rank} {score.name}
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {score.score} pts
                                </span>
                              </li>
                            ))}
                          </ol>
                        ) : null}
                        {isHost ? (
                          <button
                            type="button"
                            onClick={() => onPlayAgain()}
                            className={OVERLAY_BUTTON}
                          >
                            Play again
                          </button>
                        ) : (
                          <p className="font-display text-xs font-bold text-ink-soft">
                            Waiting for the host to start a rematch.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <section
              aria-label="Chat"
              className="flex h-32 min-h-0 shrink-0 flex-col gap-1.5 rounded-2xl border-2 border-ink bg-paper p-2 lg:h-auto lg:w-56 lg:gap-2 lg:p-2.5"
            >
              <p className="flex items-center gap-1.5 px-1 font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-ink-soft">
                <ChatIcon />
                Chat
              </p>
              <ul
                ref={chatListRef}
                aria-label="Messages"
                aria-live="polite"
                className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-0.5"
              >
                {messages.map((message) => (
                  <li key={message.id} className="flex items-start gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`grid size-5 shrink-0 place-items-center rounded-full border-2 border-ink font-display text-[9px] font-extrabold ${message.tone}`}
                    >
                      {message.initial}
                    </span>
                    <p className="min-w-0 break-words text-xs leading-snug text-ink">
                      <span className="font-display font-bold">{message.author}</span>{" "}
                      <span
                        className={
                          message.kind === "close"
                            ? "font-semibold text-primary"
                            : message.kind === "correct"
                              ? "font-semibold text-ink"
                              : ""
                        }
                      >
                        {message.text}
                      </span>
                    </p>
                  </li>
                ))}
                {messages.length === 0 ? (
                  <li className="font-display text-[11px] font-bold text-ink-soft">
                    No guesses yet.
                  </li>
                ) : null}
              </ul>
              <form onSubmit={sendMessage} className="flex shrink-0 items-center gap-1.5">
                <label htmlFor="chat-message" className="sr-only">
                  Message
                </label>
                <input
                  id="chat-message"
                  name="chat-message"
                  type="text"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={chatDisabled}
                  placeholder={chatDisabled ? "Waiting for connection…" : "Say something..."}
                  autoComplete="off"
                  maxLength={MAX_CHAT_MESSAGE_LENGTH}
                  enterKeyHint="send"
                  className="h-9 min-w-0 flex-1 rounded-xl border-2 border-ink bg-white px-2.5 text-base text-ink placeholder:text-ink-soft focus:border-primary disabled:cursor-not-allowed disabled:opacity-50 lg:text-xs"
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  disabled={chatDisabled || !draft.trim()}
                  className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl border-2 border-ink bg-highlight text-ink shadow-[2px_2px_0_0_var(--ink)] transition-colors duration-150 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                >
                  <SendIcon />
                </button>
              </form>
            </section>
          </div>
        </section>

        <SiteFooter />
      </div>
    </main>
  );
}
