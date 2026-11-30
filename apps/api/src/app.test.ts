import { describe, expect, test } from "bun:test";
import { createApp } from "./app.ts";
import type { Check } from "./checks.ts";

const up: Check = () => Promise.resolve();
const down: Check = () => Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:5432 secret"));

async function get(path: string, checks = { database: up, redis: up }) {
  const res = await createApp(checks).request(path);
  return { status: res.status, body: await res.json() };
}

describe("GET /health", () => {
  test("is ok without touching any dependency", async () => {
    const { status, body } = await get("/health", { database: down, redis: down });
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ok" });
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
    const res = await createApp({ database: up, redis: down }).request("/ready");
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

describe("OpenAPI", () => {
  test("documents both endpoints from the route schemas", async () => {
    const { status, body } = await get("/openapi.json");
    expect(status).toBe(200);
    const doc = body as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).sort()).toEqual(["/health", "/ready"]);
  });

  test("serves the docs viewer", async () => {
    const res = await createApp({ database: up, redis: up }).request("/docs");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("./openapi.json");
  });
});
