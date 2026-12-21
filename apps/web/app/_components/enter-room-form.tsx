"use client";

import { useRef, useState, type FormEvent } from "react";

const MAX_NAME_LENGTH = 20;
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]*$/u;
const STORAGE_KEY = "doodly:username";
const ROOM_STORAGE_KEY = "doodly:room";
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 4;

function createRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length]).join("");
}

function validateName(value: string): string | null {
  if (value.length === 0) {
    return "Add a name so your friends know who to blame.";
  }

  if (value.length < 2) {
    return 'Two characters minimum. Even "Al" works.';
  }

  if (!NAME_PATTERN.test(value)) {
    return "Start with a letter or number. Letters, numbers, spaces, and _ . ' - are welcome.";
  }

  return null;
}

export function EnterRoomForm() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const [createdRoom, setCreatedRoom] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function submitName(): string | null {
    const cleanName = name.trim().replace(/\s+/g, " ");
    const nextError = validateName(cleanName);

    if (nextError) {
      setError(nextError);
      inputRef.current?.focus();
      return null;
    }

    setError(null);

    try {
      window.sessionStorage.setItem(STORAGE_KEY, cleanName);
    } catch {
      // Storage can be blocked in private browsing. The name still works for this view.
    }

    return cleanName;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanName = submitName();
    if (!cleanName) {
      return;
    }

    setCreatedRoom(null);
    setSavedName(cleanName);
    // Room routing arrives with the game server. The room page can read STORAGE_KEY to greet the player.
  }

  function handleCreateRoom() {
    const cleanName = submitName();
    if (!cleanName) {
      return;
    }

    const code = createRoomCode();

    try {
      window.sessionStorage.setItem(ROOM_STORAGE_KEY, code);
    } catch {
      // Storage can be blocked in private browsing. The code still shows on screen.
    }

    setCopied(false);
    setSavedName(cleanName);
    setCreatedRoom(code);
  }

  async function copyRoomCode() {
    if (!createdRoom) {
      return;
    }

    let didCopy = false;

    try {
      await navigator.clipboard.writeText(createdRoom);
      didCopy = true;
    } catch {
      // Fall back to a temporary field when the Clipboard API is blocked.
      const field = document.createElement("textarea");
      field.value = createdRoom;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();

      try {
        didCopy = document.execCommand("copy");
      } catch {
        didCopy = false;
      }

      field.remove();
    }

    if (didCopy) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  function resetForm() {
    setSavedName(null);
    setCreatedRoom(null);
    setCopied(false);
    setError(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  if (createdRoom && savedName) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rise rounded-2xl border-2 border-ink bg-card p-5 shadow-[5px_5px_0_0_var(--ink)]"
      >
        <div className="flex items-center gap-3.5">
          <span className="grid size-12 shrink-0 place-items-center rounded-full border-2 border-ink bg-highlight">
            <svg viewBox="0 0 32 32" className="size-6" fill="none" aria-hidden="true">
              <path
                className="check-path"
                pathLength={1}
                d="M7 17.5 13.2 23.5 25 8.5"
                stroke="var(--ink)"
                strokeWidth="3.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="break-words font-display text-lg font-extrabold leading-tight">
              Custom room ready, {savedName}.
            </p>
            <p className="mt-1 text-sm leading-snug text-ink-soft">
              Share the code. Your friends can join from here.
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border-2 border-dashed border-ink/30 bg-paper px-4 py-3">
          <div className="min-w-0">
            <p className="font-mono text-[9px] font-medium uppercase tracking-[0.2em] text-ink-soft">
              Room code
            </p>
            <p className="mt-1 font-mono text-[1.45rem] font-bold leading-none tracking-[0.22em] text-ink">
              {createdRoom}
            </p>
          </div>
          <button
            type="button"
            onClick={copyRoomCode}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-2 border-ink bg-highlight px-3 font-display text-xs font-bold text-ink shadow-[2px_2px_0_0_var(--ink)] transition-colors duration-150 hover:bg-accent active:translate-x-0.5 active:translate-y-0.5"
          >
            {copied ? "Copied!" : "Copy code"}
          </button>
        </div>

        <button
          type="button"
          onClick={resetForm}
          className="mt-4 cursor-pointer font-display text-sm font-bold underline decoration-2 underline-offset-4 transition-colors duration-150 hover:text-primary"
        >
          Use a different name
        </button>
      </div>
    );
  }

  if (savedName) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rise rounded-2xl border-2 border-ink bg-card p-5 shadow-[5px_5px_0_0_var(--ink)]"
      >
        <div className="flex items-center gap-3.5">
          <span className="grid size-12 shrink-0 place-items-center rounded-full border-2 border-ink bg-highlight">
            <svg viewBox="0 0 32 32" className="size-6" fill="none" aria-hidden="true">
              <path
                className="check-path"
                pathLength={1}
                d="M7 17.5 13.2 23.5 25 8.5"
                stroke="var(--ink)"
                strokeWidth="3.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="break-words font-display text-lg font-extrabold leading-tight">
              Name locked in, {savedName}.
            </p>
            <p className="mt-1 text-sm leading-snug text-ink-soft">
              Now all you need is a room full of friends.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={resetForm}
          className="mt-4 cursor-pointer font-display text-sm font-bold underline decoration-2 underline-offset-4 transition-colors duration-150 hover:text-primary"
        >
          Use a different name
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="rounded-2xl border-2 border-ink bg-card p-4 shadow-[5px_5px_0_0_var(--ink)] sm:p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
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
        }}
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

      <button
        type="submit"
        className="btn-enter mt-4 flex h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-ink bg-primary px-4 font-display text-base font-bold text-on-primary sm:text-lg"
      >
        Enter the room
        <svg className="btn-arrow size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 12h15M13 6l6 6-6 6"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <button
        type="button"
        onClick={handleCreateRoom}
        className="btn-secondary mt-2.5 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-ink bg-card px-4 font-display text-[0.95rem] font-bold text-ink"
      >
        <span
          aria-hidden="true"
          className="grid size-5 place-items-center rounded-full bg-highlight"
        >
          <svg viewBox="0 0 12 12" className="size-3" fill="none">
            <path d="M6 2.5v7M2.5 6h7" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </span>
        Create a custom room
      </button>

      <p className="mt-3 text-center text-xs text-ink-soft">No sign-up, no email. Just a name.</p>
    </form>
  );
}
