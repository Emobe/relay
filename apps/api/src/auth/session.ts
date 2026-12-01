import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../app-env.ts";
import type { Accounts } from "./accounts.ts";

// Resolves the session cookie to one principal (user, organisation, role) and
// sets it on the request, or answers 401. Routes take the organisation from
// here only, never from the request (ADR 0003).
export function requireSession(accounts: Accounts) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = await accounts.current(c.req.raw.headers);
    if (principal === undefined) return c.json({ status: "unauthenticated" as const }, 401);
    c.set("principal", principal);
    await next();
  });
}
