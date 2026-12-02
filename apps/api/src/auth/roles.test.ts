import { describe, expect, test } from "bun:test";
import type { Role } from "@relay/shared/auth";
import { Hono } from "hono";
import type { AppEnv } from "../app-env.ts";
import { adminPrincipal, principal } from "../testing.ts";
import { requireRole } from "./roles.ts";

// A route behind requireRole, with the principal set as requireSession would.
function appFor(role: Role, ...allowed: [Role, ...Role[]]) {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set("principal", role === "admin" ? adminPrincipal : principal);
    await next();
  });
  app.get("/thing", requireRole(...allowed), (c) => c.json({ ok: true }));
  return app;
}

describe("requireRole", () => {
  test("lets an allowed role through to the handler", async () => {
    const res = await appFor("admin", "admin").request("/thing");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("answers 403 forbidden_role for any other role, without running the handler", async () => {
    const res = await appFor("dispatcher", "admin").request("/thing");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ status: "forbidden_role" });
  });

  test("accepts any of several roles", async () => {
    for (const role of ["admin", "dispatcher"] as const) {
      const res = await appFor(role, "admin", "dispatcher").request("/thing");
      expect(res.status).toBe(200);
    }
  });
});
