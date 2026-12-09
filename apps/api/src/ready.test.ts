import { testDb } from "@relay/db/testing";
import { afterAll, describe, expect, test } from "bun:test";
import { createDb } from "@relay/db/client";
import { RedisClient } from "bun";
import { createApp } from "./app.ts";
import type { Pings } from "./pings.ts";
import type { Realtime } from "./realtime.ts";
import { databaseCheck, redisCheck } from "./checks.ts";
import { noCatchUp, signedOut, RELEASE, WEB_ORIGIN } from "./testing.ts";

// Integration: needs the Compose stack (docker compose up -d --wait).
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const redisUrl = process.env["REDIS_URL"] ?? "";
// Nothing listens on port 1, so these fail fast with a refused connection.
const deadDatabaseUrl = "postgres://relay:relay@127.0.0.1:1/relay";
const deadRedisUrl = "redis://127.0.0.1:1";

const redisOptions = { connectionTimeout: 2000, enableOfflineQueue: false, maxRetries: 0 };
const db = createDb(databaseUrl);
const deadDb = createDb(deadDatabaseUrl);
const redis = new RedisClient(redisUrl, redisOptions);
const deadRedis = new RedisClient(deadRedisUrl, redisOptions);

afterAll(async () => {
  redis.close();
  deadRedis.close();
  await Promise.all([db.close(), deadDb.close()]);
});

const pings: Pings = {
  enqueue: () => Promise.reject(new Error("not used")),
  get: () => Promise.resolve(undefined),
};
const realtime: Realtime = { subscribe: () => () => undefined };

async function ready(database: typeof db, client: RedisClient) {
  const app = createApp({
    checks: { database: databaseCheck(database.db), redis: redisCheck(client) },
    pings,
    realtime,
    accounts: signedOut,
    catchUp: noCatchUp,
    db: testDb.db,
    webOrigin: WEB_ORIGIN,
    release: RELEASE,
  });
  const res = await app.request("/ready");
  return { status: res.status, body: await res.json() };
}

describe("readiness against the Compose stack", () => {
  test("is ready with real Postgres and Redis", async () => {
    const { status, body } = await ready(db, redis);
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ready", checks: { database: "up", redis: "up" } });
  });

  test("reports Redis down when it is unreachable", async () => {
    const { status, body } = await ready(db, deadRedis);
    expect(status).toBe(503);
    expect(body).toEqual({ status: "not_ready", checks: { database: "up", redis: "down" } });
  });

  test("reports the database down when it is unreachable", async () => {
    const { status, body } = await ready(deadDb, redis);
    expect(status).toBe(503);
    expect(body).toEqual({ status: "not_ready", checks: { database: "down", redis: "up" } });
  });
});
