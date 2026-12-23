import { Redis } from "ioredis";

const RETRY_BASE_DELAY_MS = 100;
const RETRY_MAX_DELAY_MS = 3_000;
const RETRY_JITTER_MS = 100;

type RedisRole = "cmd" | "pub" | "sub";

type RedisCache = Partial<Record<RedisRole, Redis>>;

type RedisGlobal = typeof globalThis & {
  __skribblRedis?: RedisCache;
};

const productionCache: RedisCache = {};

/**
 * In development, keep the cache on globalThis so Next.js / tsx fast reloads
 * reuse the same sockets instead of piling up open connections.
 */
function getCache(): RedisCache {
  if (process.env.NODE_ENV === "production") {
    return productionCache;
  }

  const globalForRedis = globalThis as RedisGlobal;
  return (globalForRedis.__skribblRedis ??= {});
}

/** Capped exponential backoff with slight jitter for ioredis reconnects. */
export function retryStrategy(times: number): number {
  const exponential = Math.min(
    RETRY_BASE_DELAY_MS * 2 ** Math.max(times - 1, 0),
    RETRY_MAX_DELAY_MS,
  );
  const jitter = Math.floor(Math.random() * (RETRY_JITTER_MS + 1));

  return Math.min(exponential + jitter, RETRY_MAX_DELAY_MS);
}

function resolveRedisUrl(url?: string): string {
  const resolved = url ?? process.env.REDIS_URL;

  if (!resolved) {
    throw new Error(
      "REDIS_URL is not set. Pass a URL or configure REDIS_URL in the environment.",
    );
  }

  return resolved;
}

function createClient(role: RedisRole, url?: string): Redis {
  // ioredis v6 defaults to RESP3; pass protocol: 2 only if a tool needs v5 compatibility.
  const client = new Redis(resolveRedisUrl(url), {
    connectionName: `doodly:${role}`,
    retryStrategy,
    // Explicitly resume active channel subscriptions after a reconnect.
    ...(role === "sub" ? { autoResubscribe: true } : {}),
  });

  // Attach immediately so transient connection errors are logged, not thrown.
  client.on("error", (error) => {
    console.error(`[redis:${role}] ${error.message}`);
  });

  return client;
}

/** Dedicated connection for normal read/write commands and Lua scripts. */
export function getRedis(url?: string): Redis {
  const cache = getCache();
  return (cache.cmd ??= createClient("cmd", url));
}

/** Dedicated connection for PUBLISHing room events across pods. */
export function getRedisPub(url?: string): Redis {
  const cache = getCache();
  return (cache.pub ??= createClient("pub", url));
}

/** Dedicated connection for SUBSCRIBE mode (`room:events:{CODE}`). */
export function getRedisSub(url?: string): Redis {
  const cache = getCache();
  return (cache.sub ??= createClient("sub", url));
}

const QUIT_TIMEOUT_MS = 1_000;

async function closeClient(client: Redis): Promise<void> {
  if (client.status === "end") {
    return;
  }

  if (client.status === "wait") {
    client.disconnect();
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      client.quit(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Redis quit timed out")),
          QUIT_TIMEOUT_MS,
        );
        timer.unref();
      }),
    ]);
    return;
  } catch {
    // Fall back to a hard disconnect if graceful QUIT fails or hangs.
    client.disconnect();
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/** Gracefully close only the Redis clients that were actually initialized. */
export async function disconnectRedis(): Promise<void> {
  const cache = getCache();
  const clients: Redis[] = [];

  for (const role of ["cmd", "pub", "sub"] as const) {
    const client = cache[role];

    if (client) {
      clients.push(client);
      delete cache[role];
    }
  }

  await Promise.allSettled(clients.map(closeClient));
}
