import { Logo } from "./logo";

export function SiteHeader({
  compact = false,
  onLogoClick,
}: {
  compact?: boolean;
  onLogoClick?: () => void;
}) {
  return (
    <header className="flex items-center justify-between gap-4">
      <Logo compact={compact} onLogoClick={onLogoClick} />
      {compact ? null : (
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
      )}
    </header>
  );
}
