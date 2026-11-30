import { createDb } from "@relay/db/client";
import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { RedisClient } from "bun";
import { createApp } from "./app.ts";
import { databaseCheck, redisCheck } from "./checks.ts";
import { env } from "./env.ts";
import { createPings } from "./pings.ts";

const { db, close: closeDb } = createDb(env.DATABASE_URL);
// No offline queue: while Redis is down a ping fails at once instead of waiting.
const redis = new RedisClient(env.REDIS_URL, {
  connectionTimeout: 2000,
  enableOfflineQueue: false,
});

const queue = createPings(env.REDIS_URL, SYSTEM_QUEUE);

const app = createApp({
  checks: { database: databaseCheck(db), redis: redisCheck(redis) },
  pings: queue.pings,
});

const server = Bun.serve({ port: env.PORT, fetch: app.fetch });
console.log(`api listening on http://localhost:${String(server.port)}`);

async function shutdown() {
  await server.stop();
  redis.close();
  await queue.close();
  await closeDb();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
