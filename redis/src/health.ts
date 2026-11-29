import { getRedis } from "./client.js";

const DEFAULT_PING_TIMEOUT_MS = 1_500;

/**
 * Check whether Redis responds to PING within the timeout.
 *
 * Returns `false` on timeout or command error so readiness probes can fail
 * fast instead of hanging.
 */
export async function pingRedis(
  timeoutMs = DEFAULT_PING_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const response = await Promise.race([
      getRedis().ping(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Redis ping timed out")),
          timeoutMs,
        );
      }),
    ]);

    return response === "PONG";
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
