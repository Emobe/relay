import { createMiddleware } from "hono/factory";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Refuses any unsafe request whose Origin is not the web app's (ADR 0003).
// Hono's csrf() only looks at form and text bodies, and every API body is
// JSON, so this checks every content type. Browsers send Origin on every
// unsafe request, so a request without one is not from a browser page and
// cannot carry a forged cookie; curl and tests may leave it out.
export function requireWebOrigin(webOrigin: string) {
  return createMiddleware(async (c, next) => {
    const origin = c.req.header("origin");
    if (!SAFE_METHODS.has(c.req.method) && origin !== undefined && origin !== webOrigin) {
      return c.json({ status: "forbidden_origin" as const }, 403);
    }
    await next();
  });
}
