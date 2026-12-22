export function SiteFooter() {
  return (
    <footer className="flex flex-col gap-4 border-t-2 border-ink/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-1.5">
        <p className="font-hand text-2xl leading-none text-ink">Draw. Guess. Argue.</p>
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-soft">
          One canvas · one word · zero talent
        </p>
      </div>

      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-soft">
          Drawn by
        </span>
        <a
          href="https://viveksahu.com"
          target="_blank"
          rel="noopener noreferrer"
          title="viveksahu.com"
          className="credit-link inline-flex items-baseline gap-1.5 font-hand text-[1.35rem] font-semibold leading-none text-ink underline decoration-ink/25 decoration-2 underline-offset-[4px]"
        >
          Vivek Sahu
          <svg
            className="credit-arrow size-2.5 self-center"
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
          <span className="sr-only"> (viveksahu.com, opens in a new tab)</span>
        </a>
      </p>
    </footer>
  );
}
