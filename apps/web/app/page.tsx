import type { Metadata } from "next";
import { Suspense } from "react";
import { EnterRoomFlow } from "./_components/enter-room-flow";
import { GameBoard } from "./_components/game-board";
import { JsonLd } from "./_components/json-ld";
import { SiteFooter } from "./_components/site-footer";
import { SiteHeader } from "./_components/site-header";
import {
  gameJsonLd,
  homeOpenGraph,
  homeTwitter,
} from "./_lib/schema";
import { SITE_DESCRIPTION, SITE_TITLE } from "./_lib/site";

export const metadata: Metadata = {
  title: {
    absolute: SITE_TITLE,
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: homeOpenGraph,
  twitter: homeTwitter,
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

export default function Home() {
  return (
    <main className="relative min-h-dvh overflow-x-clip">
      <JsonLd data={gameJsonLd} />
      <div aria-hidden="true" className="paper-grid pointer-events-none fixed inset-0 -z-10" />

      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7 lg:px-10">
        <SiteHeader />

        <section className="grid flex-1 items-center gap-20 py-12 sm:py-14 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-12 lg:py-8 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] xl:gap-14">
          <div className="relative max-w-xl">
            <div className="rise" style={{ animationDelay: "40ms" }}>
              <div className="inline-flex -rotate-2 items-center rounded-sm border-2 border-ink bg-highlight px-3 py-1.5 shadow-[3px_3px_0_0_var(--ink)]">
                <span className="font-hand text-xl font-semibold leading-none text-ink">
                  a party game for bad artists
                </span>
              </div>
            </div>

            <h1
              className="rise mt-4 font-display text-[clamp(2.35rem,6.2vw,3.65rem)] font-extrabold leading-[0.98] tracking-[-0.035em] text-ink"
              style={{ animationDelay: "100ms" }}
            >
              The word is horse.
              <br />
              The drawing is a{" "}
              <span className="relative inline-block whitespace-nowrap">
                <span
                  aria-hidden="true"
                  className="swipe-highlight absolute inset-x-[-3%] bottom-[7%] top-[24%] rounded-sm bg-highlight"
                />
                <span className="relative">masterpiece.</span>
              </span>
            </h1>

            <p
              className="rise mt-4 max-w-md text-base leading-relaxed text-ink-soft sm:text-lg"
              style={{ animationDelay: "180ms" }}
            >
              A real-time drawing game for people with big ideas and questionable pen control.
              Draw a horse, add a donkey on top, and let your friends guess what on earth you meant.
            </p>

            <div className="rise mt-6 max-w-sm" style={{ animationDelay: "260ms" }}>
              <Suspense
                fallback={
                  <div
                    aria-hidden="true"
                    className="h-[356px] rounded-2xl border-2 border-ink bg-card shadow-[5px_5px_0_0_var(--ink)] sm:h-[372px]"
                  />
                }
              >
                <EnterRoomFlow />
              </Suspense>
            </div>
          </div>

          <div className="relative pb-6 lg:pb-0 lg:pt-12">
            <GameBoard />
          </div>
        </section>

        <SiteFooter />
      </div>
    </main>
  );
}
