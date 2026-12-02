import type { Role } from "@relay/shared/auth";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../app-env.ts";

// Lets through only the given roles, or answers 403 (ADR 0003). Goes after
// requireSession, which sets the principal, and before any lookup or param
// check, so a 403 never tells a caller whether a record exists.
export function requireRole(...allowed: [Role, ...Role[]]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!allowed.includes(c.get("principal").role)) {
      return c.json({ status: "forbidden_role" as const }, 403);
    }
    await next();
  });
}
