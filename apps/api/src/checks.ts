import type { Db } from "@relay/db/client";
import type { RedisClient } from "bun";

export type Check = () => Promise<void>;

const CHECK_TIMEOUT_MS = 2000;

// Rejects if the check takes longer than the timeout, so readiness never hangs
// on a dependency that accepts the connection but never answers.
export async function withTimeout(check: Check, ms = CHECK_TIMEOUT_MS): Promise<void> {
  let timer: Timer | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`check timed out after ${String(ms)}ms`));
    }, ms);
  });
  try {
    await Promise.race([check(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function databaseCheck(db: Db): Check {
  return async () => {
    await db.execute("select 1");
  };
}

// Bun's client stops reconnecting after maxRetries, so reconnect here when it
// is down. Otherwise Redis coming back would never turn readiness green again.
export function redisCheck(client: RedisClient): Check {
  return async () => {
    if (!client.connected) await client.connect();
    await client.ping();
  };
}
