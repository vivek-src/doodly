"use client";

import Link from "next/link";
import type { MouseEvent, SVGProps } from "react";

export function LogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" {...props}>
      {/* Doodled squiggle trailing from the pencil */}
      <path
        d="M13.3 29.6C10.6 32.2 7.8 35.2 10.2 37c2.2 1.6 5.5-2.5 6-4.8.5-2.1 2.8-1.9 4.3.2 1.9 2.7 4.1 4.8 7.5 4.2 3.1-.6 5.4-2.3 6.6-5.1"
        stroke="var(--primary)"
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      {/* Pencil, angled across the doodle */}
      <g transform="rotate(36 20 20)">
        <path
          d="M15.5 9V6.5C15.5 4.9 16.7 4 18 4h4c1.3 0 2.5.9 2.5 2.5V9Z"
          fill="var(--accent)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 9h9v14.5h-9Z"
          fill="var(--highlight)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 23.5h9L20 31.5Z"
          fill="var(--card)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M18.2 28.1 20 31.2l1.8-3.1Z" fill="var(--ink)" />
      </g>
    </svg>
  );
}

export function Logo({
  compact = false,
  onLogoClick,
}: {
  compact?: boolean;
  onLogoClick?: () => void;
}) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onLogoClick) {
      return;
    }

    event.preventDefault();
    onLogoClick();
  };

  return (
    <Link
      href="/"
      aria-label="Doodly home"
      onClick={handleClick}
      className={`group inline-flex items-center rounded-xl ${compact ? "gap-2 sm:gap-2.5" : "gap-2.5"}`}
    >
      <LogoMark
        className={`shrink-0 transition-transform duration-150 group-hover:-rotate-6 group-active:rotate-0 ${
          compact ? "size-7 sm:size-9" : "size-9"
        }`}
      />
      <span
        className={`font-display font-extrabold leading-none tracking-[-0.04em] transition-colors duration-150 group-hover:text-primary-deep ${
          compact ? "text-[1.35rem] sm:text-[1.6rem]" : "text-[1.6rem]"
        }`}
      >
        Doodly
      </span>
    </Link>
  );
}
