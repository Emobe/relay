import { testDb } from "@relay/db/testing";
import { afterAll, describe, expect, jest, test } from "bun:test";
import type { RealtimeMessage } from "@relay/shared/realtime";
import { startHeartbeat } from "@relay/worker/heartbeat";
import { Redis } from "ioredis";
import { createApp } from "./app.ts";
import type { Check } from "./checks.ts";
import { KEEP_ALIVE_MS } from "./events.ts";
import type { Pings } from "./pings.ts";
import { createRealtime, type Listener, type Realtime } from "./realtime.ts";
import { noCatchUp, signedIn, signedOut, RELEASE, WEB_ORIGIN } from "./testing.ts";

const up: Check = () => Promise.resolve();
const checks = { database: up, redis: up };
const pings: Pings = {
  enqueue: () => Promise.reject(new Error("not used")),
  get: () => Promise.resolve(undefined),
};

function fakeRealtime() {
  const listeners = new Set<Listener>();
  const realtime: Realtime = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    realtime,
    listeners,
    emit(message: RealtimeMessage) {
      for (const listener of listeners) listener(message);
    },
  };
}

async function open(realtime: Realtime) {
  const res = await createApp({
    checks,
    pings,
    realtime,
    accounts: signedIn,
    catchUp: noCatchUp,
    db: testDb.db,
    webOrigin: WEB_ORIGIN,
    release: RELEASE,
  }).request("/events");
  if (res.body === null) throw new Error("no body");
  return { res, reader: res.body.pipeThrough(new TextDecoderStream()).getReader() };
}

type Reader = Awaited<ReturnType<typeof open>>["reader"];

// Reads the stream until the text so far contains `until`, or fails.
async function readUntil(reader: Reader, until: string) {
  let text = "";
  const deadline = Date.now() + 5000;
  while (!text.includes(until)) {
    if (Date.now() > deadline) throw new Error(`stream never sent ${JSON.stringify(until)}`);
    const { done, value } = await reader.read();
    if (done) throw new Error("stream ended early");
    text += value;
  }
  return text;
}

const sentAt = "2026-11-30T09:00:00.000Z";

describe("GET /events", () => {
  test("is 401 without a session, and never subscribes", async () => {
    const hub = fakeRealtime();
    const app = createApp({
      checks,
      pings,
      realtime: hub.realtime,
      accounts: signedOut,
      catchUp: noCatchUp,
      db: testDb.db,
      webOrigin: WEB_ORIGIN,
      release: RELEASE,
    });
    const res = await app.request("/events");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ status: "unauthenticated" });
    expect(hub.listeners.size).toBe(0);
  });

  test("opens an unbuffered event stream with a retry time", async () => {
    const { res, reader } = await open(fakeRealtime().realtime);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(await readUntil(reader, "\n\n")).toBe("retry: 3000\n: connected\n\n");
    await reader.cancel();
  });

  test("sends each heartbeat as an SSE event with only its data", async () => {
    const hub = fakeRealtime();
    const { reader } = await open(hub.realtime);
    await readUntil(reader, ": connected\n\n");

    hub.emit({ event: "heartbeat", data: { sentAt } });
    const frame = await readUntil(reader, "\n\n");
    expect(frame).toBe(`event: heartbeat\ndata: {"sentAt":"${sentAt}"}\n\n`);
    await reader.cancel();
  });

  test("stops listening once the client goes away", async () => {
    const hub = fakeRealtime();
    const { reader } = await open(hub.realtime);
    await readUntil(reader, ": connected\n\n");
    expect(hub.listeners.size).toBe(1);

    await reader.cancel();
    await Bun.sleep(10);
    expect(hub.listeners.size).toBe(0);
  });

  test("sends a keep-alive comment while no event arrives", async () => {
    jest.useFakeTimers();
    try {
      const { reader } = await open(fakeRealtime().realtime);
      await readUntil(reader, ": connected\n\n");
      jest.advanceTimersByTime(KEEP_ALIVE_MS);
      expect(await readUntil(reader, "\n\n")).toBe(": keep-alive\n\n");
      await reader.cancel();
    } finally {
      jest.useRealTimers();
    }
  });
});

// Integration: needs the Compose Redis (docker compose up -d --wait). Each run
// uses its own channel, so the dev worker's heartbeats never reach this test.
describe("heartbeat round trip against the Compose Redis", () => {
  const redisUrl = process.env["REDIS_URL"] ?? "";
  const channel = `realtime-test-${crypto.randomUUID()}`;
  const subscriber = createRealtime(redisUrl, channel);
  const publisher = new Redis(redisUrl);

  afterAll(async () => {
    await Promise.all([subscriber.close(), publisher.quit()]);
  });

  test("a heartbeat from the worker arrives on the API's event stream", async () => {
    await subscriber.subscribed;
    const { reader } = await open(subscriber.realtime);
    await readUntil(reader, ": connected\n\n");

    const before = Date.now();
    const heartbeat = startHeartbeat(redisUrl, channel, 100);
    try {
      const text = await readUntil(reader, "event: heartbeat\n");
      const data = /data: (.*)\n/.exec(text.slice(text.indexOf("event: heartbeat\n")))?.[1];
      const body = JSON.parse(data ?? "") as Record<string, unknown>;
      expect(Object.keys(body)).toEqual(["sentAt"]);
      expect(Date.parse(String(body["sentAt"]))).toBeGreaterThanOrEqual(before - 1000);
    } finally {
      await heartbeat.stop();
      await reader.cancel();
    }
  });

  test("drops a malformed publish instead of forwarding it", async () => {
    await subscriber.subscribed;
    const seen: RealtimeMessage[] = [];
    const unsubscribe = subscriber.realtime.subscribe((message) => seen.push(message));
    try {
      await publisher.publish(channel, JSON.stringify({ event: "heartbeat", data: { orgId: 1 } }));
      await publisher.publish(channel, "not json");
      await publisher.publish(channel, JSON.stringify({ event: "heartbeat", data: { sentAt } }));
      for (let attempt = 0; attempt < 50 && seen.length === 0; attempt++) await Bun.sleep(20);
      expect(seen).toEqual([{ event: "heartbeat", data: { sentAt } }]);
    } finally {
      unsubscribe();
    }
  });
});
