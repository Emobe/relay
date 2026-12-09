import { createDb } from "@relay/db/client";
import { advanceOrg } from "@relay/db/sim";
import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { SYSTEM_CHANNEL } from "@relay/shared/realtime";
import { createPingWorker, logPingWorker } from "@relay/worker/ping";
import { RedisClient } from "bun";
import { createApp } from "./app.ts";
import { createAccounts } from "./auth/accounts.ts";
import { createAuth } from "./auth/auth.ts";
import { DEMO_DISPATCHER, demoPassword } from "./auth/demo.ts";
import { CATCH_UP_INTERVAL_MS, createCatchUp } from "./catch-up.ts";
import { databaseCheck, redisCheck } from "./checks.ts";
import type { ApiEnv } from "./env.ts";
import { createPings } from "./pings.ts";
import { createRealtime } from "./realtime.ts";

export interface Running {
  port: number;
  close(): Promise<void>;
}

// The API on its own, as `bun src/index.ts` runs it beside the worker. The
// queue name is fixed outside tests.
export function startApi(env: ApiEnv, queueName = SYSTEM_QUEUE): Running {
  const { db, close: closeDb } = createDb(env.DATABASE_URL);
  // No offline queue: while Redis is down a ping fails at once instead of waiting.
  const redis = new RedisClient(env.REDIS_URL, {
    connectionTimeout: 2000,
    enableOfflineQueue: false,
  });

  const queue = createPings(env.REDIS_URL, queueName);
  const events = createRealtime(env.REDIS_URL, SYSTEM_CHANNEL);

  const auth = createAuth({ db, webOrigin: env.WEB_ORIGIN, secret: env.BETTER_AUTH_SECRET });

  const app = createApp({
    checks: { database: databaseCheck(db), redis: redisCheck(redis) },
    pings: queue.pings,
    realtime: events.realtime,
    accounts: createAccounts(auth, db, {
      ...DEMO_DISPATCHER,
      password: demoPassword(env.BETTER_AUTH_SECRET),
    }),
    catchUp: createCatchUp((orgId) =>
      advanceOrg(db, orgId, { minIntervalMs: CATCH_UP_INTERVAL_MS }),
    ),
    db,
    webOrigin: env.WEB_ORIGIN,
    release: env.RELEASE,
  });

  // The socket's address goes to the app for rate limiting when no proxy is in front.
  const server = Bun.serve({
    port: env.PORT,
    fetch: (request, bun) => app.fetch(request, { ip: bun.requestIP(request)?.address }),
  });

  return {
    port: server.port ?? env.PORT,
    async close() {
      // true closes open event streams too; otherwise stop waits for them forever.
      await server.stop(true);
      redis.close();
      await Promise.all([queue.close(), events.close()]);
      await closeDb();
    },
  };
}

// The API and the ping worker in one process, as the hosted container runs
// them (ADR 0004, W1). No heartbeat: hosted realtime is polling.
export function startHosted(env: ApiEnv, queueName = SYSTEM_QUEUE): Running {
  const api = startApi(env, queueName);
  const worker = createPingWorker(env.REDIS_URL, queueName);
  logPingWorker(worker, queueName);

  return {
    port: api.port,
    async close() {
      await Promise.all([api.close(), worker.close()]);
    },
  };
}

// Closes everything and exits 0 on SIGINT or SIGTERM.
export function exitOnSignal(running: Running) {
  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
