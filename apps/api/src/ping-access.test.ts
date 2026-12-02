import { describe, expect, test } from "bun:test";
import { withRollback } from "@relay/db/testing";
import { send, twoOrgs } from "./tenancy-testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait). Real
// sign-ups and sessions. Everyone who signs in is a dispatcher (PRODUCT.md), so
// a session is all the ping routes ask for.

const UNKNOWN_PING = "/ping/00000000-0000-4000-8000-000000000000";

describe("ping routes", () => {
  test("any signed-in user gets through to the handler", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      for (const cookie of [alpha, beta]) {
        // The test app's queue knows no pings, so reaching the handler is a 404.
        const res = await send(app, "GET", UNKNOWN_PING, { cookie });
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ status: "not_found" });
      }
    });
  });

  test("signed out gets 401", async () => {
    await withRollback(async (tx) => {
      const { app } = await twoOrgs(tx);
      for (const [method, path] of [
        ["POST", "/ping"],
        ["GET", UNKNOWN_PING],
      ] as const) {
        const res = await send(app, method, path);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ status: "unauthenticated" });
      }
    });
  });
});
