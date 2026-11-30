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
      aria-label="A Doodly round in progress: Majnu Bhai draws a galloping yellow horse with a blue tail and a tiny orange horse riding on its back while Chintu guesses, bhai, gadha ghode pe? A sticky note asks, kya dekha? Pyaar."
      className="rise relative mx-auto w-full max-w-[560px]"
      style={{ animationDelay: "160ms" }}
    >
      <div aria-hidden="true">
        {/* Sticky note */}
        <div className="absolute -right-2 -top-16 z-20 w-32 rotate-[5deg] sm:-right-7 sm:-top-20 sm:w-40">
          <div className="relative rounded-sm border-2 border-ink bg-highlight px-3.5 pb-3 pt-4 shadow-[4px_4px_0_0_var(--ink)] sm:px-4 sm:pb-4">
            <span className="tape" aria-hidden="true" />
            <p className="font-hand text-xl font-semibold leading-[1.05] text-ink sm:text-2xl">
              kya dekha?
              <br />
              pyaar.
            </p>
          </div>
        </div>

        {/* Guess bubble */}
        <div className="absolute -left-4 -top-8 z-20 hidden -rotate-3 items-start gap-2.5 rounded-2xl border-2 border-ink bg-card px-3.5 py-2.5 shadow-[4px_4px_0_0_var(--ink)] sm:flex sm:-left-6 lg:-left-4 xl:-left-10">
          <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-accent font-display text-xs font-extrabold text-ink">
            C
          </span>
          <div>
            <p className="font-display text-[10px] font-bold uppercase tracking-[0.14em] text-ink-soft">
              Chintu
            </p>
            <p className="font-display text-sm font-bold leading-tight">bhai, gadha ghode pe?</p>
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
                  <p className="font-display text-xs font-extrabold sm:text-sm">Majnu Bhai is drawing</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full border-2 border-ink bg-card px-2.5 py-1 font-mono text-[11px] font-bold tracking-[0.2em]">
                  H _ _ _ _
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
                {/* Crayon speed strokes around the canvas */}
                <g fill="none" strokeLinecap="round">
                  <path className="doodle-path" style={delay(120)} pathLength={1} d="M36 62 L88 30" stroke="var(--highlight)" strokeWidth="10" />
                  <path className="doodle-path" style={delay(160)} pathLength={1} d="M26 96 L72 68" stroke="var(--highlight)" strokeWidth="8" />
                  <path className="doodle-path" style={delay(200)} pathLength={1} d="M40 218 L76 184" stroke="var(--accent)" strokeWidth="7" />
                  <path className="doodle-path" style={delay(240)} pathLength={1} d="M54 240 L90 208" stroke="var(--ink)" strokeWidth="6" />
                  <path className="doodle-path" style={delay(180)} pathLength={1} d="M316 38 L360 62" stroke="var(--accent)" strokeWidth="8" />
                  <path className="doodle-path" style={delay(220)} pathLength={1} d="M332 64 L372 92" stroke="var(--ink)" strokeWidth="6" />
                  <path className="doodle-path" style={delay(260)} pathLength={1} d="M322 184 L368 208" stroke="var(--highlight)" strokeWidth="9" />
                  <path className="doodle-path" style={delay(300)} pathLength={1} d="M300 214 L350 236" stroke="var(--accent)" strokeWidth="7" />
                  <path className="doodle-path" style={delay(340)} pathLength={1} d="M264 226 L302 216" stroke="var(--ink)" strokeWidth="5" />
                </g>

                {/* Blue tail fill */}
                <path
                  className="doodle-fill"
                  style={delay(620)}
                  d="M298 112 C330 96 366 94 382 112 C394 128 384 154 362 162 C346 166 334 156 340 144 C346 136 358 136 362 126 C368 114 342 114 312 130 Z"
                  fill="var(--primary)"
                />

                {/* Big yellow horse fills */}
                <path
                  className="doodle-fill"
                  style={delay(240)}
                  d="M112 120 C154 104 226 100 282 110 C302 114 316 124 314 138 C312 154 286 164 254 166 C214 168 174 162 144 156 C126 152 116 140 112 120 Z"
                  fill="var(--highlight)"
                />
                <path
                  className="doodle-fill"
                  style={delay(300)}
                  d="M48 128 C38 122 38 110 48 106 L60 102 L68 86 L78 100 C90 102 98 110 104 122 L120 154 L100 158 L92 136 C78 136 62 134 48 128 Z"
                  fill="var(--highlight)"
                />
                <path
                  className="doodle-fill"
                  style={delay(980)}
                  d="M116 154 C98 168 72 180 48 188 L42 204 C72 198 108 182 138 164 Z"
                  fill="var(--highlight)"
                />
                <path
                  className="doodle-fill"
                  style={delay(1040)}
                  d="M128 160 C112 178 96 194 78 208 L64 204 C82 186 96 168 106 152 Z"
                  fill="var(--highlight)"
                />
                <path
                  className="doodle-fill"
                  style={delay(1100)}
                  d="M270 160 C256 178 236 192 212 204 L200 196 C222 182 242 166 254 150 Z"
                  fill="var(--highlight)"
                />
                <path
                  className="doodle-fill"
                  style={delay(1160)}
                  d="M292 152 C306 168 312 188 304 208 L288 210 C294 190 286 170 272 158 Z"
                  fill="var(--highlight)"
                />

                {/* Small orange horse fills */}
                <path
                  className="doodle-fill"
                  style={delay(700)}
                  d="M156 58 C174 50 204 52 222 64 C232 72 232 86 220 92 C206 100 176 98 158 90 C146 84 144 66 156 58 Z"
                  fill="var(--accent)"
                />
                <path
                  className="doodle-fill"
                  style={delay(760)}
                  d="M128 44 C134 36 148 36 156 42 C166 46 168 58 160 66 C152 76 138 78 130 72 C122 66 122 52 128 44 Z"
                  fill="var(--card)"
                />
                <path
                  className="doodle-fill"
                  style={delay(820)}
                  d="M126 62 C120 64 118 72 126 74 L140 72 L140 62 Z"
                  fill="var(--card)"
                />

                {/* Big horse ink outlines */}
                <g
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path
                    className="doodle-path"
                    style={delay(300)}
                    pathLength={1}
                    d="M112 120 C154 104 226 100 282 110 C302 114 316 124 314 138 C312 154 286 164 254 166 C214 168 174 162 144 156 C126 152 116 140 112 120 Z"
                  />
                  <path
                    className="doodle-path"
                    style={delay(340)}
                    pathLength={1}
                    d="M48 128 C38 122 38 110 48 106 L60 102 L68 86 L78 100 C90 102 98 110 104 122 L120 154"
                  />
                  <path
                    className="doodle-path"
                    style={delay(420)}
                    pathLength={1}
                    d="M60 102 L68 82 L75 99"
                  />
                  <path
                    className="doodle-path"
                    style={delay(980)}
                    pathLength={1}
                    d="M116 154 C98 168 72 180 48 188 L42 204 C72 198 108 182 138 164"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1040)}
                    pathLength={1}
                    d="M128 160 C112 178 96 194 78 208 L64 204 C82 186 96 168 106 152"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1100)}
                    pathLength={1}
                    d="M270 160 C256 178 236 192 212 204 L200 196 C222 182 242 166 254 150"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1160)}
                    pathLength={1}
                    d="M292 152 C306 168 312 188 304 208 L288 210 C294 190 286 170 272 158"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1220)}
                    pathLength={1}
                    d="M298 112 C330 96 366 94 382 112 C394 128 384 154 362 162 C346 166 334 156 340 144 C346 136 358 136 362 126 C368 114 342 114 312 130"
                  />
                  {/* Horse mane and mouth details */}
                  <path
                    className="doodle-path"
                    style={delay(1280)}
                    pathLength={1}
                    d="M88 108 C100 118 108 132 112 146"
                  />
                  <path
                    className="doodle-path"
                    style={delay(1320)}
                    pathLength={1}
                    d="M44 124 C52 128 60 129 68 127"
                  />
                </g>

                {/* Small orange horse ink outlines */}
                <g
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path
                    className="doodle-path"
                    style={delay(700)}
                    pathLength={1}
                    d="M156 58 C174 50 204 52 222 64 C232 72 232 86 220 92 C206 100 176 98 158 90 C146 84 144 66 156 58 Z"
                  />
                  <path
                    className="doodle-path"
                    style={delay(760)}
                    pathLength={1}
                    d="M128 44 C134 36 148 36 156 42 C166 46 168 58 160 66 C152 76 138 78 130 72 C122 66 122 52 128 44 Z"
                  />
                  <path
                    className="doodle-path"
                    style={delay(800)}
                    pathLength={1}
                    d="M132 44 L126 26 L142 38"
                  />
                  <path
                    className="doodle-path"
                    style={delay(830)}
                    pathLength={1}
                    d="M148 38 L156 22 L162 42"
                  />
                  <path
                    className="doodle-path"
                    style={delay(860)}
                    pathLength={1}
                    d="M126 62 C120 64 118 72 126 74 L140 72 L140 62 Z"
                  />
                  <path
                    className="doodle-path"
                    style={delay(890)}
                    pathLength={1}
                    d="M130 63 L130 73 M135 62 L135 73"
                  />
                  {/* Little legs standing on the big horse */}
                  <path
                    className="doodle-path"
                    style={delay(920)}
                    pathLength={1}
                    d="M166 94 L164 108 M184 97 L182 110 M204 96 L204 109 M218 92 L220 104"
                  />
                  <path
                    className="doodle-path"
                    style={delay(950)}
                    pathLength={1}
                    d="M224 70 C238 60 244 74 230 84"
                  />
                </g>

                {/* Pops: eyes and goofy teeth */}
                <circle
                  className="doodle-pop"
                  style={delay(1000)}
                  cx="80"
                  cy="110"
                  r="3.4"
                  fill="var(--ink)"
                />
                <circle
                  className="doodle-pop"
                  style={delay(1020)}
                  cx="146"
                  cy="50"
                  r="2.4"
                  fill="var(--ink)"
                />
                <path
                  className="doodle-pop"
                  style={delay(1060)}
                  d="M72 122 C78 126 86 126 92 122"
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
              </svg>
              <span className="pointer-events-none absolute bottom-1.5 left-3 -rotate-2 font-hand text-base leading-none text-ink-soft sm:text-lg">
                signed, Majnu Bhai
              </span>
            </div>

            {/* Players */}
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <PlayerChip initial="M" name="Majnu Bhai" tone="highlight" drawing />
                <PlayerChip initial="C" name="Chintu" tone="accent" />
                <PlayerChip initial="P" name="Pappu" tone="primary" />
              </div>
              <span className="hidden whitespace-nowrap font-hand text-lg leading-none text-ink-soft xl:block">
                3 kalaakaars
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
