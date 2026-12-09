import { testDb } from "@relay/db/testing";
import { afterAll, describe, expect, test } from "bun:test";
import { PingResult } from "@relay/shared/queue";
import { createPingWorker } from "@relay/worker/ping";
import { Queue } from "bullmq";
import { createApp } from "./app.ts";
import type { Check } from "./checks.ts";
import { createPings } from "./pings.ts";
import type { Realtime } from "./realtime.ts";
import { noCatchUp, signedIn, RELEASE, WEB_ORIGIN } from "./testing.ts";

// Integration: needs the Compose Redis (docker compose up -d --wait). Each run
// uses its own queue, so a dev worker on the real queue never takes these jobs.
const redisUrl = process.env["REDIS_URL"] ?? "";
const queueName = `ping-test-${crypto.randomUUID()}`;
const up: Check = () => Promise.resolve();
const checks = { database: up, redis: up };
const realtime: Realtime = { subscribe: () => () => undefined };

const live = createPings(redisUrl, queueName);
// Nothing listens on port 1, so every command is refused at once.
const dead = createPings("redis://127.0.0.1:1", queueName);
const worker = createPingWorker(redisUrl, queueName);
// Reads the queue directly, to check the worker's result and to clean up.
const inspect = new Queue(queueName, { connection: { url: redisUrl } });
const services = {
  checks,
  realtime,
  accounts: signedIn,
  catchUp: noCatchUp,
  db: testDb.db,
  webOrigin: WEB_ORIGIN,
  release: RELEASE,
};
const app = createApp({ ...services, pings: live.pings });

afterAll(async () => {
  await worker.close();
  await inspect.obliterate({ force: true });
  await Promise.all([live.close(), dead.close(), inspect.close()]);
});

async function poll(id: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const res = await app.request(`/ping/${id}`);
    const body: unknown = await res.json();
    const state = (body as { state?: string }).state;
    if (state === "completed" || state === "failed") return { res, body };
    await Bun.sleep(100);
  }
  throw new Error("ping did not finish within 5 seconds");
}

describe("ping round trip against the Compose Redis", () => {
  test("the API enqueues a ping and the worker completes it", async () => {
    const created = await app.request("/ping", { method: "POST" });
    expect(created.status).toBe(202);
    const ping = (await created.json()) as { id: string; state: string };
    expect(ping.state).toBe("waiting");

    const { res, body } = await poll(ping.id);
    expect(res.status).toBe(200);
    // Only the public fields: no queue name, attempts, data or stack traces.
    const done = body as Record<string, unknown>;
    expect(Object.keys(done).sort()).toEqual(["enqueuedAt", "finishedAt", "id", "state"]);
    expect(done["id"]).toBe(ping.id);
    expect(done["state"]).toBe("completed");
    expect(Date.parse(String(done["finishedAt"]))).toBeGreaterThanOrEqual(
      Date.parse(String(done["enqueuedAt"])),
    );

    const job = await inspect.getJob(ping.id);
    expect(PingResult.safeParse(job?.returnvalue).success).toBe(true);
  });

  test("POST /ping is 503 when Redis is unreachable", async () => {
    const res = await createApp({ ...services, pings: dead.pings }).request("/ping", {
      method: "POST",
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "queue_unavailable" });
  });
});
