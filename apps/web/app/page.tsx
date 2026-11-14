import { EnterRoomForm } from "./_components/enter-room-form";
import { GameBoard } from "./_components/game-board";
import { Logo } from "./_components/logo";

export default function Home() {
  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <div aria-hidden="true" className="paper-grid pointer-events-none fixed inset-0 -z-10" />

      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-10">
        <header className="flex items-center justify-between gap-4">
          <Logo />
          <p className="hidden items-center gap-2 rounded-full border-2 border-ink bg-card px-3.5 py-1.5 font-display text-xs font-bold shadow-[3px_3px_0_0_var(--ink)] sm:inline-flex">
            <span
              aria-hidden="true"
              className="grid size-5 place-items-center rounded-full bg-highlight"
            >
              <svg viewBox="0 0 16 16" className="size-3" fill="none">
                <path
                  d="M3.5 8.5 6.5 11.5 12.5 4.5"
                  stroke="var(--ink)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            Just a name to join
          </p>
        </header>

        <section className="grid flex-1 items-center gap-20 py-12 sm:py-14 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-12 lg:py-12 xl:gap-16">
          <div className="relative max-w-xl">
            <div className="rise" style={{ animationDelay: "40ms" }}>
              <div className="inline-flex -rotate-2 items-center rounded-sm border-2 border-ink bg-highlight px-3 py-1.5 shadow-[3px_3px_0_0_var(--ink)]">
                <span className="font-hand text-xl font-semibold leading-none text-ink">
                  a party game for bad artists
                </span>
              </div>
            </div>

            <h1
              className="rise mt-5 font-display text-[clamp(2.35rem,6.2vw,3.65rem)] font-extrabold leading-[0.98] tracking-[-0.035em] text-ink"
              style={{ animationDelay: "100ms" }}
            >
              The word is cat.
              <br />
              The drawing is a{" "}
              <span className="relative inline-block whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="swipe-highlight absolute inset-x-[-3%] bottom-[7%] top-[24%] rounded-sm bg-highlight"
                />
                <span className="relative">potato.</span>
              </span>
            </h1>

            <p
              className="rise mt-5 max-w-md text-base leading-relaxed text-ink-soft sm:text-lg"
              style={{ animationDelay: "180ms" }}
            >
              A real-time drawing game for people with big ideas and questionable pen control.
              Type a name and jump in. Your friends will do the rest.
            </p>

            <div className="rise mt-7 max-w-[430px]" style={{ animationDelay: "260ms" }}>
              <EnterRoomForm />
            </div>
          </div>

          <div className="relative pb-6 lg:pb-0">
            <GameBoard />
          </div>
        </section>

        <footer className="flex flex-col gap-6 border-t-2 border-dashed border-ink/15 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1.5">
            <p className="font-hand text-2xl leading-none text-ink">Draw. Guess. Argue.</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-soft">
              One canvas · one word · zero talent
            </p>
          </div>

          <a
            href="https://viveksahu.com"
            target="_blank"
            rel="noopener noreferrer"
            className="credit-tag flex w-fit -rotate-1 items-center gap-3 rounded-2xl border-2 border-ink bg-card py-2.5 pl-2.5 pr-4 shadow-[4px_4px_0_0_var(--ink)]"
          >
            <span
              aria-hidden="true"
              className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-ink bg-accent"
            >
              <svg viewBox="0 0 24 24" className="size-6" fill="none">
                <g stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round">
                  <path d="M12 4.5v15" />
                  <path d="M4.5 12h15" />
                  <path d="M6.7 6.7l10.6 10.6" />
                  <path d="M17.3 6.7 6.7 17.3" />
                </g>
              </svg>
            </span>
            <span className="flex flex-col">
              <span className="font-mono text-[9px] font-medium uppercase tracking-[0.2em] text-ink-soft">
                Drawn by
              </span>
              <span className="mt-1 font-display text-[1.05rem] font-extrabold leading-none tracking-[-0.01em] text-ink">
                Vivek Sahu
              </span>
              <span className="mt-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
                viveksahu.com
                <svg
                  className="credit-arrow size-3"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3 9 9 3M4 3h5v5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </footer>
      </div>
    </main>
  );
}
