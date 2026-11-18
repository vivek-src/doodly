import type { SVGProps } from "react";

export function LogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" {...props}>
      <path
        d="M20 7.5c-.8 8.6-.8 17.4 0 25.5"
        stroke="var(--primary)"
        strokeWidth="4.6"
        strokeLinecap="round"
      />
      <path
        d="M8.2 13.4c7.8 4.2 15.8 8.9 23.4 14.1"
        stroke="var(--accent)"
        strokeWidth="4.6"
        strokeLinecap="round"
      />
      <path
        d="M31.8 13.2c-7.7 4.9-15.7 9.4-23.5 13.8"
        stroke="var(--ink)"
        strokeWidth="4.6"
        strokeLinecap="round"
      />
      <circle cx="20" cy="20" r="2.6" fill="var(--highlight)" stroke="var(--ink)" strokeWidth="1.6" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`inline-flex items-center ${compact ? "gap-2 sm:gap-2.5" : "gap-2.5"}`}>
      <LogoMark className={compact ? "size-7 sm:size-9" : "size-9"} />
      <span
        className={`font-display font-extrabold leading-none tracking-[-0.04em] ${
          compact ? "text-[1.35rem] sm:text-[1.6rem]" : "text-[1.6rem]"
        }`}
      >
        Doodly
      </span>
    </span>
  );
}
