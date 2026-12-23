import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { JsonLd } from "./_components/json-ld";
import { SiteFooter } from "./_components/site-footer";
import { SiteHeader } from "./_components/site-header";
import { SITE_DESCRIPTION, SITE_TITLE } from "./_lib/site";
import { notFoundJsonLd } from "./_lib/schema";

export const metadata: Metadata = {
  title: "Page Not Found",
  description: SITE_DESCRIPTION,
  robots: "noindex, follow",
  alternates: {
    canonical: "/404",
  },
  openGraph: {
    title: "Page Not Found | Doodly",
    description: SITE_DESCRIPTION,
    type: "website",
    siteName: "Doodly",
    url: "/404",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Doodly landing card: a marker sketch of a yellow horse with a tiny orange donkey on its back, a sticky note reading kya dekha? pyaar, and the headline The word is horse. The drawing is a masterpiece.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Page Not Found | Doodly",
    description: SITE_DESCRIPTION,
    images: ["/og-image.png"],
  },
};

function delay(ms: number): CSSProperties {
  return { "--d": `${ms}ms` } as CSSProperties;
}

function ArrowIcon() {
  return (
    <svg
      className="btn-arrow size-4"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5 12h13M12.5 6.5 18 12l-5.5 5.5"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function NotFound() {
  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <JsonLd data={notFoundJsonLd} />
      <div
        aria-hidden="true"
        className="paper-grid pointer-events-none fixed inset-0 -z-10"
      />

      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-10">
        <SiteHeader />

        <section className="grid flex-1 items-center gap-16 py-12 sm:gap-20 sm:py-14 lg:grid-cols-[minmax(0,0.98fr)_minmax(0,1.02fr)] lg:gap-12 lg:py-8 xl:gap-14">
          <div
            className="rise relative mx-auto max-w-xl text-center lg:mx-0 lg:text-left"
            style={{ animationDelay: "40ms" }}
          >
            <div className="inline-flex -rotate-2 items-center rounded-sm border-2 border-ink bg-highlight px-3 py-1.5 shadow-[3px_3px_0_0_var(--ink)]">
              <span className="font-hand text-xl font-semibold leading-none text-ink">
                404 · wrong page
              </span>
            </div>

            <h1 className="mt-4 font-display text-[clamp(2.35rem,6.2vw,3.65rem)] font-extrabold leading-[0.98] tracking-[-0.035em] text-ink">
              This page doodled
              <br />
              off the canvas.
            </h1>

            <p className="mx-auto mt-4 max-w-md text-base leading-relaxed text-ink-soft sm:text-lg lg:mx-0">
              The link you followed does not lead to a room. Head back home and
              start a fresh drawing.
            </p>

            <Link
              href="/"
              className="btn-enter mt-6 inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-ink bg-primary px-5 font-display text-base font-bold text-on-primary sm:h-13 sm:text-lg"
            >
              Back to home
              <ArrowIcon />
            </Link>
          </div>

          <div
            className="rise relative pb-6 lg:pb-0 lg:pt-12"
            style={{ animationDelay: "160ms" }}
          >
            <figure
              role="img"
              aria-label="A hand-drawn 404 scribbled on a canvas while a sticky note says wrong page and Chintu guesses, bhai, is that a 404?"
              className="relative mx-auto w-full max-w-[560px]"
            >
              <div aria-hidden="true">
                {/* Sticky note */}
                <div className="absolute -right-2 -top-16 z-20 w-32 rotate-[5deg] sm:-right-7 sm:-top-20 sm:w-40">
                  <div className="relative rounded-sm border-2 border-ink bg-highlight px-3.5 pb-3 pt-4 shadow-[4px_4px_0_0_var(--ink)] sm:px-4 sm:pb-4">
                    <span className="tape" aria-hidden="true" />
                    <p className="font-hand text-xl font-semibold leading-[1.05] text-ink sm:text-2xl">
                      wrong page.
                      <br />
                      try again.
                    </p>
                  </div>
                </div>

                {/* Guess bubble */}
                <div className="absolute -left-4 top-[38%] z-20 hidden -rotate-3 items-start gap-2.5 rounded-2xl border-2 border-ink bg-card px-3.5 py-2.5 shadow-[4px_4px_0_0_var(--ink)] sm:flex sm:-left-6 lg:-left-4 xl:-left-10">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-accent font-display text-xs font-extrabold text-ink">
                    C
                  </span>
                  <div>
                    <p className="font-display text-[10px] font-bold uppercase tracking-[0.14em] text-ink-soft">
                      Chintu
                    </p>
                    <p className="font-display text-sm font-bold leading-tight">
                      bhai, is that a 404?
                    </p>
                  </div>
                </div>

                {/* Board card */}
                <div className="relative rotate-[-1.2deg] rounded-[30px] border-2 border-ink bg-card p-3 shadow-[10px_10px_0_0_var(--ink)] sm:p-4">
                  <div className="rounded-[22px] border-2 border-ink bg-paper/60 p-3 sm:p-4">
                    {/* Top bar */}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
                      <div className="flex items-center gap-2">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-ink bg-highlight">
                          <svg
                            className="size-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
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
                            Lost page
                          </p>
                          <p className="font-display text-xs font-extrabold sm:text-sm">
                            Nobody is drawing here
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full border-2 border-ink bg-accent px-2.5 py-1 font-mono text-[11px] font-bold tracking-[0.2em] text-ink">
                          404
                        </span>
                      </div>
                    </div>

                    {/* Canvas */}
                    <div className="relative mt-3 overflow-hidden rounded-2xl border-2 border-ink bg-white">
                      <div
                        className="canvas-grid absolute inset-0"
                        aria-hidden="true"
                      />
                      <svg
                        viewBox="0 0 400 260"
                        className="relative block h-auto w-full"
                        aria-hidden="true"
                      >
                        {/* Highlighter swipe */}
                        <path
                          className="doodle-fill"
                          d="M76 82 C140 70 268 66 336 78 C350 80 354 94 350 110 L340 180 C336 198 322 206 302 208 C238 214 154 212 96 208 C78 206 68 196 68 178 L68 108 C68 92 70 84 76 82 Z"
                          fill="var(--highlight)"
                        />

                        <g
                          fill="none"
                          stroke="var(--primary)"
                          strokeWidth="11"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          {/* First 4 */}
                          <path
                            className="doodle-path"
                            style={delay(260)}
                            pathLength={1}
                            d="M142 82 C126 112 108 144 90 176 L160 176"
                          />
                          <path
                            className="doodle-path"
                            style={delay(360)}
                            pathLength={1}
                            d="M142 82 L142 196"
                          />

                          {/* Zero */}
                          <path
                            className="doodle-path"
                            style={delay(640)}
                            pathLength={1}
                            d="M204 82 C228 80 242 104 240 140 C238 174 222 196 200 196 C178 196 162 174 164 138 C166 102 182 82 204 82 Z"
                          />

                          {/* Second 4 */}
                          <path
                            className="doodle-path"
                            style={delay(980)}
                            pathLength={1}
                            d="M310 82 C294 112 276 144 258 176 L328 176"
                          />
                          <path
                            className="doodle-path"
                            style={delay(1080)}
                            pathLength={1}
                            d="M310 82 L310 196"
                          />
                        </g>

                        {/* Underline squiggle */}
                        <path
                          className="doodle-path"
                          style={delay(1320)}
                          pathLength={1}
                          d="M98 226 C154 218 254 220 310 228"
                          fill="none"
                          stroke="var(--accent)"
                          strokeWidth="8"
                          strokeLinecap="round"
                        />

                        {/* Little doodle sparkles */}
                        <g
                          className="doodle-pop"
                          style={delay(1180)}
                          fill="none"
                          stroke="var(--accent)"
                          strokeWidth="3.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M74 54c1.2 7.2 3.6 9.6 10.8 11.2-7.2 1.6-9.6 4.4-10.8 11.2-1.2-6.8-3.6-9.6-10.8-11.2 7.2-1.6 9.6-4 10.8-11.2Z" />
                          <path d="M334 196c.9 5.4 2.7 7.2 8.1 8.4-5.4 1.2-7.2 3.3-8.1 8.4-.9-5.1-2.7-7.2-8.1-8.4 5.4-1.2 7.2-3 8.1-8.4Z" />
                        </g>
                      </svg>

                      <span className="pointer-events-none absolute bottom-1.5 left-3 -rotate-2 font-hand text-base leading-none text-ink-soft sm:text-lg">
                        definitely not a room
                      </span>
                    </div>

                    {/* Players */}
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-card py-1 pl-1 pr-1 sm:pr-2.5">
                          <span className="grid size-7 place-items-center rounded-full border-2 border-ink bg-highlight font-display text-xs font-extrabold text-ink">
                            M
                          </span>
                          <span className="hidden whitespace-nowrap font-display text-xs font-bold sm:inline">
                            Majnu Bhai
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-card py-1 pl-1 pr-1 sm:pr-2.5">
                          <span className="grid size-7 place-items-center rounded-full border-2 border-ink bg-accent font-display text-xs font-extrabold text-ink">
                            C
                          </span>
                          <span className="hidden whitespace-nowrap font-display text-xs font-bold sm:inline">
                            Chintu
                          </span>
                        </span>
                      </div>
                      <span className="hidden whitespace-nowrap font-hand text-lg leading-none text-ink-soft xl:block">
                        0 kalaakaars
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
          </div>
        </section>

        <SiteFooter />
      </div>
    </main>
  );
}
