import { testDb } from "@relay/db/testing";
import { describe, expect, test } from "bun:test";
import { type Checks, createApp } from "./app.ts";
import type { Check } from "./checks.ts";
import type { Pings } from "./pings.ts";
import type { Realtime } from "./realtime.ts";
import { noCatchUp, signedIn, RELEASE, WEB_ORIGIN } from "./testing.ts";

const up: Check = () => Promise.resolve();
const down: Check = () => Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:5432 secret"));

const refused = () => Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:6379 secret"));
const noPings: Pings = { enqueue: refused, get: () => Promise.resolve(undefined) };
const deadPings: Pings = { enqueue: refused, get: refused };
const realtime: Realtime = { subscribe: () => () => undefined };

function app(checks: Checks = { database: up, redis: up }, pings = noPings) {
  return createApp({
    checks,
    pings,
    realtime,
    // Signed in, so the ping routes reach their handlers.
    accounts: signedIn,
    catchUp: noCatchUp,
    db: testDb.db,
    webOrigin: WEB_ORIGIN,
    release: RELEASE,
  });
}

async function get(path: string, checks?: Checks) {
  const res = await app(checks).request(path);
  return { status: res.status, body: await res.json() };
}

describe("GET /health", () => {
  test("is ok and names the release, without touching any dependency", async () => {
    const { status, body } = await get("/health", { database: down, redis: down });
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ok", release: RELEASE });
  });
});

describe("GET /ready", () => {
  test("is ready when both dependencies answer", async () => {
    const { status, body } = await get("/ready");
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ready", checks: { database: "up", redis: "up" } });
  });

  test("is 503 when the database is down", async () => {
    const { status, body } = await get("/ready", { database: down, redis: up });
    expect(status).toBe(503);
    expect(body).toEqual({ status: "not_ready", checks: { database: "down", redis: "up" } });
  });

  test("is 503 when Redis is down, and never echoes the error", async () => {
    const res = await app({ database: up, redis: down }).request("/ready");
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({
      status: "not_ready",
      checks: { database: "up", redis: "down" },
    });
    expect(text).not.toContain("ECONNREFUSED");
    expect(text).not.toContain("secret");
  });

  test("marks a check that never answers as down", async () => {
    const hang: Check = () => new Promise(() => undefined);
    const started = performance.now();
    const { status, body } = await get("/ready", { database: hang, redis: up });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(status).toBe(503);
    expect(body).toEqual({ status: "not_ready", checks: { database: "down", redis: "up" } });
  });
});

describe("ping routes", () => {
  test("POST /ping is 503 when the queue is down, and never echoes the error", async () => {
    const res = await app().request("/ping", { method: "POST" });
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ status: "queue_unavailable" });
    expect(text).not.toContain("secret");
  });

  test("GET /ping/{id} is 404 for an unknown ping", async () => {
    const { status, body } = await get(`/ping/${crypto.randomUUID()}`);
    expect(status).toBe(404);
    expect(body).toEqual({ status: "not_found" });
  });

  test("GET /ping/{id} is 400 when the id is not a uuid", async () => {
    const res = await app().request("/ping/1");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ status: "invalid_request", fields: ["id"] });
  });

  test("GET /ping/{id} is 503 when the queue is down", async () => {
    const res = await app(undefined, deadPings).request(`/ping/${crypto.randomUUID()}`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "queue_unavailable" });
  });
});

describe("OpenAPI", () => {
  test("documents every endpoint from the route schemas", async () => {
    const { status, body } = await get("/openapi.json");
    expect(status).toBe(200);
    const doc = body as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/auth/demo",
      "/auth/sign-in",
      "/auth/sign-out",
      "/auth/sign-up",
      "/events",
      "/health",
      "/jobs",
      "/jobs/new-orders",
      "/jobs/{id}",
      "/jobs/{id}/assign",
      "/jobs/{id}/cancel",
      "/jobs/{id}/suggested-drivers",
      "/jobs/{id}/unassign",
      "/me",
      "/members",
      "/members/{id}",
      "/ping",
      "/ping/{id}",
      "/ready",
    ]);
    const events = doc.paths["/events"] as {
      get: { responses: Record<string, { content: Record<string, unknown> }> };
    };
    expect(Object.keys(events.get.responses["200"]?.content ?? {})).toEqual(["text/event-stream"]);
  });

  test("no response schema has an internal id or org_id, and signed-in routes need the session cookie", async () => {
    const { body } = await get("/openapi.json");
    const doc = body as {
      paths: Record<string, Record<string, { security?: unknown }>>;
      components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> };
    };
    const schemas = JSON.stringify(doc.components.schemas);
    for (const field of ["orgId", "org_id", "userId", "organizationId", "token"]) {
      expect(schemas).not.toContain(`"${field}"`);
    }
    expect(doc.components.securitySchemes["session"]).toEqual({
      type: "apiKey",
      in: "cookie",
      name: "relay.session_token",
    });
    for (const path of [
      "/me",
      "/events",
      "/jobs",
      "/jobs/{id}/suggested-drivers",
      "/members",
      "/members/{id}",
      "/ping/{id}",
    ]) {
      expect(doc.paths[path]?.["get"]?.security).toEqual([{ session: [] }]);
    }
    const actions = ["assign", "unassign", "cancel"].map((action) => `/jobs/{id}/${action}`);
    for (const path of ["/ping", ...actions]) {
      expect(doc.paths[path]?.["post"]?.security).toEqual([{ session: [] }]);
    }
  });

  test("the ping routes document 401 and no 403: any signed-in user may ping", async () => {
    const { body } = await get("/openapi.json");
    const doc = body as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    for (const [path, method] of [
      ["/ping", "post"],
      ["/ping/{id}", "get"],
    ] as const) {
      const responses = Object.keys(doc.paths[path]?.[method]?.responses ?? {});
      expect(responses).toContain("401");
      expect(responses).not.toContain("403");
    }
  });

  test("serves the docs viewer", async () => {
    const res = await app().request("/docs");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("./openapi.json");
  });
});
