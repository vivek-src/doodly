"use client";

import { useRef, useState, type FormEvent } from "react";
import { playerNameSchema, roomCodeSchema } from "@doodly/shared";

const MAX_NAME_LENGTH = 20;
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]*$/u;
const ROOM_MODES = [
  { value: "play", label: "Play" },
  { value: "create", label: "Create" },
  { value: "join", label: "Join" },
] as const;
export type RoomMode = (typeof ROOM_MODES)[number]["value"];

function normalizeRoomCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

function validateRoomCode(value: string): string | null {
  if (value.length === 0) {
    return "Enter a room code to join.";
  }

  if (value.length < 4 || value.length > 6) {
    return "Room codes are 4 to 6 letters or numbers.";
  }

  if (!roomCodeSchema.safeParse(value).success) {
    return "Use uppercase letters and numbers only.";
  }

  return null;
}

function validateName(value: string): string | null {
  if (value.length === 0) {
    return "Add a name so your friends know who to blame.";
  }

  if (value.length < 2) {
    return 'Two characters minimum. Even "Al" works.';
  }

  if (!NAME_PATTERN.test(value) || !playerNameSchema.safeParse(value).success) {
    return "Start with a letter or number. Letters, numbers, spaces, and _ . ' - are welcome.";
  }

  return null;
}

export type EnterRoomFormProps = {
  initialMode?: RoomMode;
  initialRoomCode?: string;
  pending?: boolean;
  serverError?: string | null;
  onClearServerError?: () => void;
  onPlay: (name: string) => void;
  onCreate: (name: string) => void;
  onJoin: (name: string, roomCode: string) => void;
};

export function EnterRoomForm({
  initialMode = "play",
  initialRoomCode = "",
  pending = false,
  serverError = null,
  onClearServerError,
  onPlay,
  onCreate,
  onJoin,
}: EnterRoomFormProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<RoomMode>(initialMode);
  const [name, setName] = useState("");
  const [roomCode, setRoomCode] = useState(() =>
    normalizeRoomCode(initialRoomCode),
  );
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  function submitName(): string | null {
    const cleanName = name.trim().replace(/\s+/g, " ");
    const nextError = validateName(cleanName);

    if (nextError) {
      setError(nextError);
      inputRef.current?.focus();
      return null;
    }

    setError(null);
    return cleanName;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    const cleanName = submitName();
    if (!cleanName) {
      return;
    }

    if (mode === "play") {
      setCodeError(null);
      onPlay(cleanName);
      return;
    }

    if (mode === "create") {
      setCodeError(null);
      onCreate(cleanName);
      return;
    }

    const cleanCode = normalizeRoomCode(roomCode);
    const nextCodeError = validateRoomCode(cleanCode);
    if (nextCodeError) {
      setCodeError(nextCodeError);
      codeInputRef.current?.focus();
      return;
    }

    setCodeError(null);
    onJoin(cleanName, cleanCode);
  }

  function selectMode(nextMode: RoomMode) {
    setMode(nextMode);
    setCodeError(null);
    if (serverError) {
      onClearServerError?.();
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-busy={pending}
      className="rounded-2xl border-2 border-ink bg-card p-4 shadow-[5px_5px_0_0_var(--ink)] sm:p-5"
    >
      <div
        role="group"
        aria-label="Room mode"
        className="grid grid-cols-3 gap-1 rounded-xl border-2 border-ink bg-paper p-1"
      >
        {ROOM_MODES.map((option) => {
          const active = mode === option.value;

          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              disabled={pending}
              onClick={() => selectMode(option.value)}
              className={`h-9 cursor-pointer rounded-lg font-display text-sm font-bold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
                active
                  ? "bg-primary text-on-primary"
                  : "text-ink-soft hover:bg-card hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-3">
        <label htmlFor="username" className="font-display text-sm font-bold">
          Your name
        </label>
        <span className="font-mono text-[11px] tabular-nums text-ink-soft" aria-hidden="true">
          {name.length}/{MAX_NAME_LENGTH}
        </span>
      </div>

      <input
        ref={inputRef}
        id="username"
        name="username"
        type="text"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          if (error) {
            setError(null);
          }
          if (serverError) {
            onClearServerError?.();
          }
        }}
        disabled={pending}
        maxLength={MAX_NAME_LENGTH}
        placeholder="e.g. Picasso's nephew"
        autoComplete="nickname"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="go"
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "username-error username-hint" : "username-hint"}
        className="mt-2 h-13 w-full rounded-xl border-2 border-ink bg-white px-3.5 font-display text-base font-medium text-ink placeholder:font-sans placeholder:font-normal placeholder:text-ink-soft focus:border-primary sm:text-lg"
      />

      {error ? (
        <p
          id="username-error"
          role="alert"
          className="mt-2.5 flex items-start gap-2 text-sm font-medium leading-snug text-ink"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-accent font-mono text-[10px] font-bold leading-none text-ink"
          >
            !
          </span>
          {error}
        </p>
      ) : null}

      <p id="username-hint" className="mt-2 text-xs leading-relaxed text-ink-soft">
        2 to 20 characters. Letters, numbers, spaces, and simple punctuation.
      </p>

      {mode === "join" ? (
        <div className="mt-3">
          <label htmlFor="room-code" className="font-display text-sm font-bold">
            Room code
          </label>
          <input
            ref={codeInputRef}
            id="room-code"
            name="room-code"
            type="text"
            value={roomCode}
            onChange={(event) => {
              setRoomCode(normalizeRoomCode(event.target.value));
              if (codeError) {
                setCodeError(null);
              }
              if (serverError) {
                onClearServerError?.();
              }
            }}
            disabled={pending}
            maxLength={6}
            placeholder="e.g. 7K2P"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-invalid={codeError ? true : undefined}
            aria-describedby={codeError ? "room-code-error" : undefined}
            className="mt-2 h-13 w-full rounded-xl border-2 border-ink bg-white px-3.5 font-display text-base font-medium text-ink placeholder:font-sans placeholder:font-normal placeholder:text-ink-soft focus:border-primary sm:text-lg"
          />

          {codeError ? (
            <p
              id="room-code-error"
              role="alert"
              className="mt-2.5 flex items-start gap-2 text-sm font-medium leading-snug text-ink"
            >
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-accent font-mono text-[10px] font-bold leading-none text-ink"
              >
                !
              </span>
              {codeError}
            </p>
          ) : null}
        </div>
      ) : null}

      {serverError ? (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl border-2 border-ink bg-accent px-3 py-2 text-sm font-medium leading-snug text-ink"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-card font-mono text-[10px] font-bold leading-none text-ink"
          >
            !
          </span>
          {serverError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="btn-enter mt-4 flex h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-ink bg-primary px-4 font-display text-base font-bold text-on-primary disabled:cursor-not-allowed disabled:opacity-60 sm:text-lg"
      >
        {pending
          ? mode === "join"
            ? "Joining room…"
            : mode === "create"
              ? "Creating room…"
              : "Finding a room…"
          : mode === "join"
            ? "Join room"
            : mode === "create"
              ? "Create a room"
              : "Start playing"}
        {mode === "create" ? (
          <svg className="size-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <svg className="btn-arrow size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 12h15M13 6l6 6-6 6"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>

      <p className="mt-3 text-center text-xs text-ink-soft">
        {mode === "join"
          ? "Use the code a friend shared."
          : mode === "create"
            ? "Get a code to share with friends."
            : "No sign-up, no email. Just a name."}
      </p>
    </form>
  );
}
