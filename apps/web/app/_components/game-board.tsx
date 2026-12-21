import type { CSSProperties } from "react";

function delay(ms: number): CSSProperties {
  return { "--d": `${ms}ms` } as CSSProperties;
}

function PlayerChip({
  initial,
  name,
  tone,
  drawing = false,
}: {
  initial: string;
  name: string;
  tone: "highlight" | "accent" | "primary";
  drawing?: boolean;
}) {
  const toneClass =
    tone === "highlight"
      ? "bg-highlight text-ink"
      : tone === "accent"
        ? "bg-accent text-ink"
        : "bg-primary text-on-primary";

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-card py-1 pl-1 pr-1 sm:pr-2.5">
      <span
        className={`grid size-7 place-items-center rounded-full border-2 border-ink font-display text-xs font-extrabold ${toneClass}`}
      >
        {initial}
      </span>
      <span className="hidden whitespace-nowrap font-display text-xs font-bold sm:inline">{name}</span>
      {drawing ? (
        <svg className="hidden size-3.5 sm:block" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

export function GameBoard() {
  return (
    <figure
      role="img"
      aria-label="A Doodly round in progress: Bob Ross draws a potato with cat ears while Squint guesses, is that a potato? A sticky note insists, it's a cat. Probably."
      className="rise relative mx-auto w-full max-w-[560px]"
      style={{ animationDelay: "160ms" }}
    >
      <div aria-hidden="true">
        {/* Sticky note */}
        <div className="absolute -right-2 -top-16 z-20 w-32 rotate-[5deg] sm:-right-7 sm:-top-20 sm:w-40">
          <div className="relative rounded-sm border-2 border-ink bg-highlight px-3.5 pb-3 pt-4 shadow-[4px_4px_0_0_var(--ink)] sm:px-4 sm:pb-4">
            <span className="tape" aria-hidden="true" />
            <p className="font-hand text-xl font-semibold leading-[1.05] text-ink sm:text-2xl">
              it&apos;s a cat.
              <br />
              probably.
            </p>
          </div>
        </div>

        {/* Guess bubble */}
        <div className="absolute -left-4 top-[38%] z-20 hidden -rotate-3 items-start gap-2.5 rounded-2xl border-2 border-ink bg-card px-3.5 py-2.5 shadow-[4px_4px_0_0_var(--ink)] sm:flex sm:-left-6 lg:-left-4 xl:-left-10">
          <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-accent font-display text-xs font-extrabold text-ink">
            S
          </span>
          <div>
            <p className="font-display text-[10px] font-bold uppercase tracking-[0.14em] text-ink-soft">
              Squint
            </p>
            <p className="font-display text-sm font-bold leading-tight">is that a potato?</p>
          </div>
        </div>

        {/* Board card */}
        <div className="relative rotate-[-1.2deg] rounded-[30px] border-2 border-ink bg-card p-3 shadow-[10px_10px_0_0_var(--ink)] sm:p-4">
          <div className="rounded-[22px] border-2 border-ink bg-paper/60 p-3 sm:p-4">
            {/* Top bar */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
              <div className="flex items-center gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-ink bg-highlight">
                  <svg className="size-3.5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"
                      stroke="var(--ink)"
                      strokeWidth="2.6"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <div className="leading-tight">
                  <p className="font-mono text-[9px] font-medium uppercase tracking-[0.18em] text-ink-soft">
                    Room 7K2P
                  </p>
                  <p className="font-display text-xs font-extrabold sm:text-sm">Bob Ross is drawing</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full border-2 border-ink bg-card px-2.5 py-1 font-mono text-[11px] font-bold tracking-[0.2em]">
                  C _ _
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border-2 border-ink bg-accent px-2 py-1 font-mono text-[11px] font-bold text-ink">
                  <svg className="size-3" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="2" />
                    <path
                      d="M8 5v3.2l2 1.2"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  0:42
                </span>
              </div>
            </div>

            {/* Canvas */}
            <div className="relative mt-3 overflow-hidden rounded-2xl border-2 border-ink bg-white">
              <div className="canvas-grid absolute inset-0" aria-hidden="true" />
              <svg
                viewBox="0 0 400 260"
                className="relative block h-auto w-full"
                aria-hidden="true"
              >
                {/* Highlighter swipe */}
                <path
                  className="doodle-fill"
                  d="M104 108 C150 94 236 86 298 84 C310 84 316 92 314 104 L306 190 C304 202 296 208 284 210 C226 218 164 220 118 214 C104 212 96 204 96 190 L92 126 C91 116 95 110 104 108 Z"
                  fill="var(--highlight)"
                />

                <g
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {/* Potato body */}
                  <path
                    className="doodle-path"
                    style={delay(260)}
                    pathLength={1}
                    d="M201 64 C243 58 279 86 286 128 C294 174 266 208 222 215 C176 222 137 200 130 158 C123 114 157 68 201 64 Z"
                  />
                  {/* Ears */}
                  <path
                    className="doodle-path"
                    style={delay(480)}
                    pathLength={1}
                    d="M160 73 C152 58 148 42 150 32 C165 39 180 51 189 61"
                  />
                  <path
                    className="doodle-path"
                    style={delay(520)}
                    pathLength={1}
                    d="M230 60 C241 49 255 37 269 31 C268 47 262 63 253 76"
                  />
                  {/* Legs */}
                  <path
                    className="doodle-path"
                    style={delay(880)}
                    pathLength={1}
                    d="M176 212 C173 222 173 231 176 237"
                  />
                  <path
                    className="doodle-path"
                    style={delay(920)}
                    pathLength={1}
                    d="M228 211 C232 221 233 229 231 236"
                  />
                  {/* Tail */}
                  <path
                    className="doodle-path"
                    style={delay(1000)}
                    pathLength={1}
                    d="M286 170 C307 164 319 150 317 134 C315 121 302 117 294 126"
                  />
                  {/* Mouth */}
                  <path
                    className="doodle-path"
                    style={delay(1250)}
                    pathLength={1}
                    d="M200 149 C197 160 188 163 182 159"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1300)}
                    pathLength={1}
                    d="M200 149 C203 160 212 163 218 159"
                  />
                  {/* Whiskers */}
                  <path
                    className="doodle-path"
                    style={delay(1360)}
                    pathLength={1}
                    d="M166 143 C150 139 137 137 126 139"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1400)}
                    pathLength={1}
                    d="M166 152 C150 152 137 154 127 159"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1440)}
                    pathLength={1}
                    d="M168 161 C154 165 143 171 135 179"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1380)}
                    pathLength={1}
                    d="M235 139 C251 135 264 133 275 135"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1420)}
                    pathLength={1}
                    d="M235 148 C251 148 264 150 274 155"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1460)}
                    pathLength={1}
                    d="M232 157 C246 161 257 167 265 175"
                  />
                </g>

                {/* Eyes */}
                <circle
                  className="doodle-pop"
                  style={delay(1150)}
                  cx="177"
                  cy="127"
                  r="4.6"
                  fill="var(--primary)"
                />
                <circle
                  className="doodle-pop"
                  style={delay(1220)}
                  cx="226"
                  cy="123"
                  r="4.6"
                  fill="var(--primary)"
                />

                {/* Nose */}
                <path
                  className="doodle-pop"
                  style={delay(1080)}
                  d="M193 140 L207 140 L200 149 Z"
                  fill="var(--accent)"
                  stroke="var(--primary)"
                  strokeWidth="3.5"
                  strokeLinejoin="round"
                />

                {/* Potato spots */}
                <circle
                  className="doodle-pop"
                  style={delay(1000)}
                  cx="157"
                  cy="104"
                  r="3.2"
                  fill="var(--primary)"
                  fillOpacity="0.4"
                />
                <circle
                  className="doodle-pop"
                  style={delay(1040)}
                  cx="253"
                  cy="180"
                  r="3.6"
                  fill="var(--primary)"
                  fillOpacity="0.4"
                />
                <circle
                  className="doodle-pop"
                  style={delay(1080)}
                  cx="213"
                  cy="196"
                  r="2.6"
                  fill="var(--primary)"
                  fillOpacity="0.4"
                />
              </svg>
              <span className="pointer-events-none absolute bottom-1.5 left-3 -rotate-2 font-hand text-base leading-none text-ink-soft sm:text-lg">
                not to scale
              </span>
            </div>

            {/* Players */}
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <PlayerChip initial="B" name="Bob Ross" tone="highlight" drawing />
                <PlayerChip initial="S" name="Squint" tone="accent" />
                <PlayerChip initial="M" name="Muse" tone="primary" />
              </div>
              <span className="hidden whitespace-nowrap font-hand text-lg leading-none text-ink-soft xl:block">
                3 doodlers
              </span>
            </div>
          </div>
        </div>

        {/* Sparkle */}
        <svg
          className="absolute -bottom-9 right-4 hidden h-14 w-14 rotate-12 text-primary sm:block"
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M24 4c1.5 9 4.5 12 14 14-9.5 2-12.5 5-14 14-1.5-9-4.5-12-14-14 9.5-2 12.5-5 14-14Z"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </figure>
  );
}
