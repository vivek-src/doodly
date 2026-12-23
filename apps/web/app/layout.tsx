import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Caveat, Geist, Geist_Mono } from "next/font/google";
import { GameSocketProvider } from "./_components/game-socket-provider";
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

export const metadata: Metadata = {
  title: "Doodly | A drawing game for bad artists",
  description:
    "The word is horse. The drawing is a masterpiece. Pick a name, enter a room, and play a real-time drawing and guessing game with friends. Draw a horse, add a donkey on top, and let everyone guess.",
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
        <GameSocketProvider>{children}</GameSocketProvider>
      </body>
    </html>
  );
}
