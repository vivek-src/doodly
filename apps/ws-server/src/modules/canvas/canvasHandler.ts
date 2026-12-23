import type {
  ClientAction,
  ErrorCode,
  PlayerId,
  ServerEvent,
  Stroke,
  Tool,
} from "@doodly/shared";
import {
  getRedis,
  MAX_STROKE_BUFFER,
  normalizeRoomCode,
  publishRoomEvent,
  ROOM_IDLE_TTL_SEC,
  roomMetaKey,
  roomStrokesKey,
} from "@doodly/redis";

/** Maximum points accepted in one `canvas:stroke` frame (~20-30ms batch). */
export const MAX_POINTS_PER_FRAME = 256;

/** Largest accepted brush size in normalized canvas units. */
export const MAX_BRUSH_SIZE = 100;

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const DRAWING_PHASE = "drawing";

export type CanvasStrokeAction = Extract<
  ClientAction,
  { type: "canvas:stroke" }
>;
export type CanvasUndoAction = Extract<ClientAction, { type: "canvas:undo" }>;
export type CanvasClearAction = Extract<ClientAction, { type: "canvas:clear" }>;
export type CanvasClientAction =
  | CanvasStrokeAction
  | CanvasUndoAction
  | CanvasClearAction;

export type CanvasErrorCode = Extract<
  ErrorCode,
  "ROOM_NOT_FOUND" | "WRONG_PHASE" | "NOT_DRAWER" | "INVALID_STROKE"
>;

export type CanvasActionResult =
  | { ok: true; event: ServerEvent | null }
  | { ok: false; code: CanvasErrorCode; message: string };

export type StrokeValidationResult =
  | { ok: true; stroke: Stroke }
  | { ok: false; message: string };

export type CanvasHandlerInput = {
  roomCode: string;
  senderId: PlayerId;
  action: CanvasClientAction;
};

export type CanvasStrokeInput = {
  roomCode: string;
  senderId: PlayerId;
  stroke: unknown;
};

export type CanvasBaseInput = {
  roomCode: string;
  senderId: PlayerId;
};

/**
 * Internal Pub/Sub envelope matching the roomSync plan: broadcast the event
 * to local room sockets while skipping the drawer/sender.
 */
type CanvasBroadcastEnvelope = {
  type: "broadcast";
  event: ServerEvent;
  excludePlayerId: PlayerId;
};

const CANVAS_ACCESS_LUA = `
local function checkCanvasAccess(metaKey, senderId)
  if redis.call("EXISTS", metaKey) == 0 then
    return "NOT_FOUND"
  end

  if redis.call("HGET", metaKey, "phase") ~= "drawing" then
    return "WRONG_PHASE"
  end

  if redis.call("HGET", metaKey, "drawerId") ~= senderId then
    return "NOT_DRAWER"
  end

  return nil
end
`;

/**
 * KEYS: meta, strokes
 * ARGV: senderId, strokeEntryJson, maxBuffer, idleTtlSec
 */
const APPEND_STROKE_LUA = `${CANVAS_ACCESS_LUA}
local metaKey = KEYS[1]
local strokesKey = KEYS[2]
local senderId = ARGV[1]
local strokeJson = ARGV[2]
local maxBuffer = tonumber(ARGV[3]) or 1000
local idleTtlSec = tonumber(ARGV[4]) or 0

local denied = checkCanvasAccess(metaKey, senderId)

if denied then
  return denied
end

redis.call("RPUSH", strokesKey, strokeJson)

if maxBuffer > 0 then
  redis.call("LTRIM", strokesKey, -maxBuffer, -1)
end

if idleTtlSec > 0 then
  redis.call("EXPIRE", strokesKey, idleTtlSec)
end

return "OK"
`;

/**
 * Pops the latest stroke group (all trailing entries sharing the same stroke
 * id) and returns its stroke id.
 *
 * KEYS: meta, strokes
 * ARGV: senderId, idleTtlSec
 */
const UNDO_STROKE_LUA = `${CANVAS_ACCESS_LUA}
local metaKey = KEYS[1]
local strokesKey = KEYS[2]
local senderId = ARGV[1]
local idleTtlSec = tonumber(ARGV[2]) or 0

local denied = checkCanvasAccess(metaKey, senderId)

if denied then
  return denied
end

local raw = redis.call("RPOP", strokesKey)

if not raw then
  return { "OK", "" }
end

local ok, entry = pcall(cjson.decode, raw)

if not ok
  or type(entry) ~= "table"
  or type(entry.stroke) ~= "table"
  or type(entry.stroke.id) ~= "string" then
  return { "OK", "" }
end

local strokeId = entry.stroke.id

while true do
  local prevRaw = redis.call("LINDEX", strokesKey, -1)

  if not prevRaw then
    break
  end

  local prevOk, prev = pcall(cjson.decode, prevRaw)

  if prevOk
    and type(prev) == "table"
    and type(prev.stroke) == "table"
    and prev.stroke.id == strokeId then
    redis.call("RPOP", strokesKey)
  else
    break
  end
end

if idleTtlSec > 0 and redis.call("EXISTS", strokesKey) == 1 then
  redis.call("EXPIRE", strokesKey, idleTtlSec)
end

return { "OK", strokeId }
`;

/**
 * KEYS: meta, strokes
 * ARGV: senderId
 */
const CLEAR_CANVAS_LUA = `${CANVAS_ACCESS_LUA}
local metaKey = KEYS[1]
local strokesKey = KEYS[2]
local senderId = ARGV[1]

local denied = checkCanvasAccess(metaKey, senderId)

if denied then
  return denied
end

redis.call("DEL", strokesKey)
return "OK"
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function canvasError(code: CanvasErrorCode, message: string): CanvasActionResult {
  return { ok: false, code, message };
}

/**
 * Validate and normalize an incoming stroke.
 *
 * - Color must be `#RRGGBB`.
 * - Brush size must be positive and <= MAX_BRUSH_SIZE.
 * - Coordinates are clamped to 0.0-1.0; non-finite values are rejected.
 * - Points per frame are capped to encourage 20-30ms batching.
 */
export function validateCanvasStroke(input: unknown): StrokeValidationResult {
  if (!isRecord(input)) {
    return { ok: false, message: "Stroke must be an object." };
  }

  const { id, points, tool, color, size } = input;

  if (typeof id !== "string" || id.length === 0) {
    return { ok: false, message: "Stroke id is required." };
  }

  if (tool !== "pen" && tool !== "eraser") {
    return { ok: false, message: "Unsupported drawing tool." };
  }

  if (typeof color !== "string" || !HEX_COLOR_PATTERN.test(color)) {
    return { ok: false, message: "Stroke color must be a #RRGGBB hex value." };
  }

  if (
    typeof size !== "number" ||
    !Number.isFinite(size) ||
    size <= 0 ||
    size > MAX_BRUSH_SIZE
  ) {
    return {
      ok: false,
      message: `Stroke size must be between 0 and ${MAX_BRUSH_SIZE}.`,
    };
  }

  if (!Array.isArray(points) || points.length === 0) {
    return { ok: false, message: "Stroke must include at least one point." };
  }

  if (points.length > MAX_POINTS_PER_FRAME) {
    return {
      ok: false,
      message: `Stroke exceeds ${MAX_POINTS_PER_FRAME} points per frame.`,
    };
  }

  const sanitizedPoints: Stroke["points"] = [];

  for (const point of points) {
    if (!isRecord(point)) {
      return { ok: false, message: "Stroke points must be objects." };
    }

    const { x, y } = point;

    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return {
        ok: false,
        message: "Stroke coordinates must be finite numbers.",
      };
    }

    sanitizedPoints.push({ x: clamp01(x), y: clamp01(y) });
  }

  return {
    ok: true,
    stroke: {
      id,
      points: sanitizedPoints,
      tool: tool as Tool,
      color,
      size,
    },
  };
}

function parseRoomCode(raw: string): string | null {
  try {
    return normalizeRoomCode(raw);
  } catch {
    return null;
  }
}

function mapAccessFailure(result: unknown): CanvasActionResult | null {
  if (result === "NOT_FOUND") {
    return canvasError("ROOM_NOT_FOUND", "Room not found.");
  }

  if (result === "WRONG_PHASE") {
    return canvasError(
      "WRONG_PHASE",
      "Canvas can only be modified during the drawing phase.",
    );
  }

  if (result === "NOT_DRAWER") {
    return canvasError(
      "NOT_DRAWER",
      "Only the active drawer can modify the canvas.",
    );
  }

  return null;
}

async function publishCanvasEvent(
  roomCode: string,
  event: ServerEvent,
  excludePlayerId: PlayerId,
): Promise<void> {
  const envelope: CanvasBroadcastEnvelope = {
    type: "broadcast",
    event,
    excludePlayerId,
  };

  await publishRoomEvent(roomCode, envelope);
}

export async function handleCanvasStroke(
  input: CanvasStrokeInput,
): Promise<CanvasActionResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return canvasError("ROOM_NOT_FOUND", "Room not found.");
  }

  const validation = validateCanvasStroke(input.stroke);

  if (!validation.ok) {
    return canvasError("INVALID_STROKE", validation.message);
  }

  const { stroke } = validation;
  const redis = getRedis();
  const result = await redis.eval(
    APPEND_STROKE_LUA,
    2,
    roomMetaKey(roomCode),
    roomStrokesKey(roomCode),
    input.senderId,
    JSON.stringify({ playerId: input.senderId, stroke }),
    String(MAX_STROKE_BUFFER),
    String(ROOM_IDLE_TTL_SEC),
  );

  if (result !== "OK") {
    const failure = mapAccessFailure(result);

    if (!failure) {
      throw new Error("Unexpected canvas stroke result from Redis.");
    }

    return failure;
  }

  const event: ServerEvent = {
    type: "stroke:added",
    playerId: input.senderId,
    stroke,
  };

  await publishCanvasEvent(roomCode, event, input.senderId);
  return { ok: true, event };
}

export async function handleCanvasUndo(
  input: CanvasBaseInput,
): Promise<CanvasActionResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return canvasError("ROOM_NOT_FOUND", "Room not found.");
  }

  const redis = getRedis();
  const result = await redis.eval(
    UNDO_STROKE_LUA,
    2,
    roomMetaKey(roomCode),
    roomStrokesKey(roomCode),
    input.senderId,
    String(ROOM_IDLE_TTL_SEC),
  );

  if (Array.isArray(result) && result[0] === "OK") {
    const strokeId = typeof result[1] === "string" ? result[1] : "";

    if (!strokeId) {
      return { ok: true, event: null };
    }

    const event: ServerEvent = {
      type: "canvas:undone",
      playerId: input.senderId,
      strokeId,
    };

    await publishCanvasEvent(roomCode, event, input.senderId);
    return { ok: true, event };
  }

  const failure = mapAccessFailure(result);

  if (!failure) {
    throw new Error("Unexpected canvas undo result from Redis.");
  }

  return failure;
}

export async function handleCanvasClear(
  input: CanvasBaseInput,
): Promise<CanvasActionResult> {
  const roomCode = parseRoomCode(input.roomCode);

  if (!roomCode) {
    return canvasError("ROOM_NOT_FOUND", "Room not found.");
  }

  const redis = getRedis();
  const result = await redis.eval(
    CLEAR_CANVAS_LUA,
    2,
    roomMetaKey(roomCode),
    roomStrokesKey(roomCode),
    input.senderId,
  );

  if (result !== "OK") {
    const failure = mapAccessFailure(result);

    if (!failure) {
      throw new Error("Unexpected canvas clear result from Redis.");
    }

    return failure;
  }

  const event: ServerEvent = {
    type: "canvas:cleared",
    playerId: input.senderId,
  };

  await publishCanvasEvent(roomCode, event, input.senderId);
  return { ok: true, event };
}

/** Dispatch a validated canvas action to the matching handler. */
export async function handleCanvasAction(
  input: CanvasHandlerInput,
): Promise<CanvasActionResult> {
  switch (input.action.type) {
    case "canvas:stroke":
      return handleCanvasStroke({
        roomCode: input.roomCode,
        senderId: input.senderId,
        stroke: input.action.stroke,
      });
    case "canvas:undo":
      return handleCanvasUndo({
        roomCode: input.roomCode,
        senderId: input.senderId,
      });
    case "canvas:clear":
      return handleCanvasClear({
        roomCode: input.roomCode,
        senderId: input.senderId,
      });
  }
}
