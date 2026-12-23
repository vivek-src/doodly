export type WebSocketUrlResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

/**
 * Resolve the public WebSocket endpoint configured for the web app.
 *
 * Only `NEXT_PUBLIC_WS_URL` is exposed to the browser; Redis credentials stay
 * in the root `.env` consumed by the server-side packages.
 */
export function resolveWebSocketUrl(): WebSocketUrlResult {
  const raw = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:3003/ws";
  const value = typeof raw === "string" ? raw.trim() : "";

  if (!value) {
    return {
      ok: false,
      message: "NEXT_PUBLIC_WS_URL is not configured for the web app.",
    };
  }

  try {
    const parsed = new URL(value);

    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      return {
        ok: false,
        message: "NEXT_PUBLIC_WS_URL must start with ws:// or wss://.",
      };
    }
  } catch {
    return {
      ok: false,
      message: "NEXT_PUBLIC_WS_URL must be a valid WebSocket URL.",
    };
  }

  return { ok: true, url: value };
}
