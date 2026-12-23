import type { ClientAction } from "@doodly/shared";

export type RateLimitCategory = "draw" | "chat" | "room" | "default";

export type TokenBucketConfig = {
  /** Maximum burst size. */
  capacity: number;
  /** Tokens replenished per second. */
  refillPerSecond: number;
};

export type RateLimitConfig = Record<RateLimitCategory, TokenBucketConfig>;

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  draw: { capacity: 60, refillPerSecond: 40 },
  chat: { capacity: 3, refillPerSecond: 1 },
  room: { capacity: 3, refillPerSecond: 0.25 },
  default: { capacity: 10, refillPerSecond: 5 },
};

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

type Bucket = {
  tokens: number;
  updatedAt: number;
};

const bucketsBySocket = new Map<
  string,
  Map<RateLimitCategory, Bucket>
>();

export function getRateLimitCategory(
  actionType: ClientAction["type"],
): RateLimitCategory {
  switch (actionType) {
    case "canvas:stroke":
      return "draw";
    case "chat:guess":
      return "chat";
    case "room:quick_join":
    case "room:create":
    case "room:join":
      return "room";
    default:
      return "default";
  }
}

/**
 * Consume one token from a socket's bucket for the given category.
 *
 * Buckets refill lazily from timestamps, so there are no per-socket timers.
 */
export function consumeRateLimit(
  socketId: string,
  category: RateLimitCategory,
  now = Date.now(),
): RateLimitResult {
  const config = DEFAULT_RATE_LIMITS[category];

  let buckets = bucketsBySocket.get(socketId);

  if (!buckets) {
    buckets = new Map<RateLimitCategory, Bucket>();
    bucketsBySocket.set(socketId, buckets);
  }

  let bucket = buckets.get(category);

  if (!bucket) {
    bucket = { tokens: config.capacity, updatedAt: now };
    buckets.set(category, bucket);
  }

  const elapsedSeconds = Math.max(0, (now - bucket.updatedAt) / 1000);
  bucket.tokens = Math.min(
    config.capacity,
    bucket.tokens + elapsedSeconds * config.refillPerSecond,
  );
  bucket.updatedAt = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { allowed: true };
  }

  const retryAfterMs = Math.ceil(
    ((1 - bucket.tokens) / config.refillPerSecond) * 1000,
  );

  return { allowed: false, retryAfterMs };
}

/** Clear every bucket belonging to a disconnected socket. */
export function removeSocketRateLimit(socketId: string): void {
  bucketsBySocket.delete(socketId);
}

/** Clear all rate-limit state (useful in tests/shutdown). */
export function resetRateLimiter(): void {
  bucketsBySocket.clear();
}
