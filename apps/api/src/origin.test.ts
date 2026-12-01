import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { requireWebOrigin } from "./origin.ts";

const WEB = "http://localhost:3100";
const app = new Hono().use(requireWebOrigin(WEB)).all("/", (c) => c.text("ok"));

function send(method: string, headers: Record<string, string> = {}) {
  return app.request("/", { method, headers });
}

describe("requireWebOrigin", () => {
  test("refuses unsafe requests from another origin, whatever the content type", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const type of ["application/json", "text/plain", "multipart/form-data"]) {
        const res = await send(method, { origin: "https://evil.example", "content-type": type });
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ status: "forbidden_origin" });
      }
    }
  });

  test("refuses the opaque origin a sandboxed page sends", async () => {
    expect((await send("POST", { origin: "null" })).status).toBe(403);
  });

  test("refuses a lookalike origin on another port or scheme", async () => {
    for (const origin of ["http://localhost:3101", "https://localhost:3100"]) {
      expect((await send("POST", { origin })).status).toBe(403);
    }
  });

  test("allows the web origin, and requests that carry no Origin", async () => {
    expect((await send("POST", { origin: WEB })).status).toBe(200);
    expect((await send("POST")).status).toBe(200);
  });

  test("never blocks safe methods", async () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect((await send(method, { origin: "https://evil.example" })).status).toBe(200);
    }
  });
});
