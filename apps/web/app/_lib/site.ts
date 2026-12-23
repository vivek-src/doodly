const siteUrlFromEnv = process.env.NEXT_PUBLIC_SITE_URL?.trim();

export const SITE_URL = new URL(
  siteUrlFromEnv || "https://doodly.viveksahu.com",
);

export const SITE_NAME = "Doodly";

export const SITE_TITLE = "Doodly | A drawing game for bad artists";

export const SITE_DESCRIPTION =
  "A real-time multiplayer drawing and guessing game for bad artists. Draw a horse, add a donkey on top, and let friends guess. No sign-up needed.";

export const OG_IMAGE_PATH = "/og-image.png";

export const OG_IMAGE_ALT =
  "Doodly landing card: a marker sketch of a yellow horse with a tiny orange donkey on its back, a sticky note reading kya dekha? pyaar, and the headline The word is horse. The drawing is a masterpiece.";

export function absoluteUrl(path = "/"): string {
  return new URL(path, SITE_URL).toString();
}
