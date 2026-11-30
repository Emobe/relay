import { createDb } from "@relay/db/client";
import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { SYSTEM_CHANNEL } from "@relay/shared/realtime";
import { RedisClient } from "bun";
import { createApp } from "./app.ts";
import { databaseCheck, redisCheck } from "./checks.ts";
import { env } from "./env.ts";
import { createPings } from "./pings.ts";
import { createRealtime } from "./realtime.ts";

const { db, close: closeDb } = createDb(env.DATABASE_URL);
// No offline queue: while Redis is down a ping fails at once instead of waiting.
const redis = new RedisClient(env.REDIS_URL, {
  connectionTimeout: 2000,
  enableOfflineQueue: false,
});

const queue = createPings(env.REDIS_URL, SYSTEM_QUEUE);
const events = createRealtime(env.REDIS_URL, SYSTEM_CHANNEL);

const app = createApp({
  checks: { database: databaseCheck(db), redis: redisCheck(redis) },
  pings: queue.pings,
  realtime: events.realtime,
});

const server = Bun.serve({ port: env.PORT, fetch: app.fetch });
console.log(`api listening on http://localhost:${String(server.port)}`);

async function shutdown() {
  // true closes open event streams too; otherwise stop waits for them forever.
  await server.stop(true);
  redis.close();
  await Promise.all([queue.close(), events.close()]);
  await closeDb();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
