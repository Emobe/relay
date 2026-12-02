import { describe, expect, test } from "bun:test";
import { setTestRole, withRollback } from "@relay/db/testing";
import { ana, ben, send, twoOrgs } from "./tenancy-testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait). Real
// sign-ups and sessions; the role is read from the membership on each request.

const UNKNOWN_PING = "/ping/00000000-0000-4000-8000-000000000000";

describe("admin-only routes", () => {
  test("an admin gets through to the handler", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      // The test app's queue knows no pings, so reaching the handler is a 404.
      const res = await send(app, "GET", UNKNOWN_PING, { cookie: alpha });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ status: "not_found" });
    });
  });

  test("a dispatcher gets 403 forbidden_role on every ping route, before any lookup", async () => {
    await withRollback(async (tx) => {
      const { app, beta } = await twoOrgs(tx);
      await setTestRole(tx, ben.email, "dispatcher");
      const requests = [
        ["POST", "/ping"],
        ["GET", UNKNOWN_PING],
        // Not a uuid: refused for the role before the param is checked.
        ["GET", "/ping/nope"],
      ] as const;
      for (const [method, path] of requests) {
        const res = await send(app, method, path, { cookie: beta });
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ status: "forbidden_role" });
      }
    });
  });

  test("signed out gets 401 before the role is checked", async () => {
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

  test("a role change applies on the next request with the same session", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      expect((await send(app, "GET", UNKNOWN_PING, { cookie: alpha })).status).toBe(404);

      await setTestRole(tx, ana.email, "dispatcher");
      expect((await send(app, "GET", UNKNOWN_PING, { cookie: alpha })).status).toBe(403);
      const me = await send(app, "GET", "/me", { cookie: alpha });
      expect(((await me.json()) as { role: string }).role).toBe("dispatcher");

      await setTestRole(tx, ana.email, "admin");
      expect((await send(app, "GET", UNKNOWN_PING, { cookie: alpha })).status).toBe(404);
    });
  });

  test("a dispatcher still reads their own organisation's members", async () => {
    await withRollback(async (tx) => {
      const { app, beta } = await twoOrgs(tx);
      await setTestRole(tx, ben.email, "dispatcher");
      const res = await send(app, "GET", "/members", { cookie: beta });
      expect(res.status).toBe(200);
    });
  });
});
