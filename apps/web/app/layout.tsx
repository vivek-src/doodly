import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Caveat, Geist, Geist_Mono } from "next/font/google";
import { GameSocketProvider } from "./_components/game-socket-provider";
import { JsonLd } from "./_components/json-ld";
import {
  homeOpenGraph,
  homeTwitter,
  siteJsonLd,
} from "./_lib/schema";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "./_lib/site";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
});

const caveat = Caveat({
  variable: "--font-caveat",
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
});

const googleSiteVerification =
  process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim();

export const metadata: Metadata = {
  metadataBase: SITE_URL,
  title: {
    default: SITE_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "drawing game",
    "guessing game",
    "online pictionary",
    "multiplayer drawing game",
    "party game",
    "free browser game",
    "Doodly",
  ],
  authors: [{ name: "Vivek Sahu", url: "https://viveksahu.com" }],
  creator: "Vivek Sahu",
  publisher: "Vivek Sahu",
  category: "games",
  openGraph: homeOpenGraph,
  twitter: homeTwitter,
  verification: googleSiteVerification
    ? { google: googleSiteVerification }
    : undefined,
};

export const viewport: Viewport = {
  themeColor: "#eaf7fc",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${bricolage.variable} ${caveat.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <JsonLd data={siteJsonLd} />
        <GameSocketProvider>{children}</GameSocketProvider>
      </body>
    </html>
  );
}
