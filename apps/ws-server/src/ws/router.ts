import {
  clientActionSchema,
  type ClientAction,
  type ErrorCode,
  type ServerEvent,
} from "@doodly/shared";

export type ErrorEvent = Extract<ServerEvent, { type: "error" }>;

export type ClientFrameResult =
  | { readonly ok: true; readonly action: ClientAction }
  | { readonly ok: false; readonly error: ErrorEvent };

export const INVALID_PAYLOAD_MESSAGE = "Invalid message payload.";

export function createErrorEvent(code: ErrorCode, message: string): ErrorEvent {
  return { type: "error", code, message };
}

export function invalidPayloadError(): ErrorEvent {
  return createErrorEvent("INVALID_PAYLOAD", INVALID_PAYLOAD_MESSAGE);
}

/**
 * Safely parse and validate a raw client text frame.
 *
 * Malformed JSON and schema failures return a structured error event instead
 * of throwing, so a bad frame can never crash the socket server.
 */
export function parseClientFrame(raw: string): ClientFrameResult {
  try {
    const value: unknown = JSON.parse(raw);
    const result = clientActionSchema.safeParse(value);

    if (!result.success) {
      return { ok: false, error: invalidPayloadError() };
    }

    return { ok: true, action: result.data };
  } catch {
    return { ok: false, error: invalidPayloadError() };
  }
}
