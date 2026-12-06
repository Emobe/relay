import { afterAll, describe, expect, test } from "bun:test";
import { PING_JOB } from "@relay/shared/queue";
import { Queue } from "bullmq";
import type { ApiEnv } from "./env.ts";
import { type Running, startApi, startHosted } from "./server.ts";
import { WEB_ORIGIN } from "./testing.ts";

// Integration: needs the Compose Postgres and Redis (docker compose up -d
// --wait). Each run uses its own queue, so a dev worker on the real queue never
// takes these jobs, and port 0 so a running dev API is no obstacle.
const queueName = `server-test-${crypto.randomUUID()}`;
const env: ApiEnv = {
  DATABASE_URL: process.env["DATABASE_URL"] ?? "",
  REDIS_URL: process.env["REDIS_URL"] ?? "",
  PORT: 0,
  WEB_ORIGIN,
  BETTER_AUTH_SECRET: process.env["BETTER_AUTH_SECRET"] ?? "",
  RELEASE: "0123abc",
};
const inspect = new Queue(queueName, { connection: { url: env.REDIS_URL } });

afterAll(async () => {
  await inspect.obliterate({ force: true });
  await inspect.close();
});

// Polls until the job leaves waiting, for up to 5 seconds.
async function settled(id: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const state = await inspect.getJobState(id);
    if (state === "completed" || state === "failed") return state;
    await Bun.sleep(100);
  }
  return inspect.getJobState(id);
}

async function health(running: Running) {
  const res = await fetch(`http://localhost:${String(running.port)}/health`);
  return { status: res.status, body: await res.json() };
}

describe("the API on its own", () => {
  test("serves the release on /health and leaves pings to the worker process", async () => {
    const api = startApi(env, queueName);
    try {
      expect(await health(api)).toEqual({
        status: 200,
        body: { status: "ok", release: "0123abc" },
      });
      const job = await inspect.add(PING_JOB, {});
      await Bun.sleep(500);
      expect(await inspect.getJobState(String(job.id))).toBe("waiting");
      await inspect.remove(String(job.id));
    } finally {
      await api.close();
    }
  });
});

describe("the hosted process", () => {
  test("serves the API and completes pings in the same process", async () => {
    const hosted = startHosted(env, queueName);
    try {
      expect(await health(hosted)).toEqual({
        status: 200,
        body: { status: "ok", release: "0123abc" },
      });
      const job = await inspect.add(PING_JOB, {});
      expect(await settled(String(job.id))).toBe("completed");
    } finally {
      await hosted.close();
    }
    // Closed: the port no longer answers.
    const after = await fetch(`http://localhost:${String(hosted.port)}/health`).then(
      () => "answered",
      () => "refused",
    );
    expect(after).toBe("refused");
  });
});
