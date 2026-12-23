import {
  OG_IMAGE_ALT,
  OG_IMAGE_PATH,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "./site";

const siteOrigin = SITE_URL.origin;
const personId = `${siteOrigin}/#person`;
const websiteId = `${siteOrigin}/#website`;

const ogImage = {
  url: OG_IMAGE_PATH,
  width: 1200,
  height: 630,
  alt: OG_IMAGE_ALT,
  type: "image/png",
};

export const siteJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": websiteId,
      url: `${siteOrigin}/`,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      inLanguage: "en",
      publisher: {
        "@id": personId,
      },
    },
    {
      "@type": "Person",
      "@id": personId,
      name: "Vivek Sahu",
      url: "https://viveksahu.com",
    },
  ],
};

export const gameJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: SITE_NAME,
  url: `${siteOrigin}/`,
  description: SITE_DESCRIPTION,
  applicationCategory: "GameApplication",
  operatingSystem: "Web",
  browserRequirements: "Requires JavaScript and WebSocket support",
  isAccessibleForFree: true,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  featureList: [
    "Real-time multiplayer drawing and guessing",
    "Quick join, private rooms, and room codes",
    "In-browser drawing canvas with pen, eraser, undo, and clear",
    "Timed rounds with hints, scores, and rematches",
  ],
  publisher: {
    "@id": personId,
  },
};

export const homeOpenGraph = {
  type: "website" as const,
  url: "/",
  siteName: SITE_NAME,
  locale: "en_IN",
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  images: [ogImage],
};

export const homeTwitter = {
  card: "summary_large_image" as const,
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  images: [ogImage],
};

export const roomTitle = "Play a room";
export const roomDescription =
  "Join a Doodly room and play real-time drawing and guessing with friends. Pick a name, share a room code, and turn a horse into a masterpiece.";

export const roomOpenGraph = {
  type: "website" as const,
  url: "/room",
  siteName: SITE_NAME,
  locale: "en_IN",
  title: `${roomTitle} | ${SITE_NAME}`,
  description: roomDescription,
  images: [ogImage],
};

export const roomTwitter = {
  card: "summary_large_image" as const,
  title: `${roomTitle} | ${SITE_NAME}`,
  description: roomDescription,
  images: [ogImage],
};

export const roomJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Doodly Room",
  url: `${SITE_URL.origin}/room`,
  description: roomDescription,
  applicationCategory: "GameApplication",
  operatingSystem: "Web",
  browserRequirements: "Requires JavaScript and WebSocket support",
  isAccessibleForFree: true,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  featureList: [
    "Real-time multiplayer drawing and guessing",
    "Private rooms with shareable codes",
    "In-browser drawing canvas with tools",
    "Timed rounds with scoring",
  ],
};

export const notFoundJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: "Page Not Found",
  description: "The requested page was not found.",
  url: `${SITE_URL.origin}/404`,
};
