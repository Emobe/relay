import type { Context } from "hono";
import type { AppEnv } from "./app-env.ts";

// The key the per-IP rate limits count against. Hosted, requests come through
// Vercel's rewrite, which replaces any X-Forwarded-For the visitor sent with
// the visitor's own address; Cloudflare and Render then append theirs. So the
// first entry is the visitor. A client that calls the API directly can still
// choose it; the per-email sign-in limit does not depend on this. Locally,
// Next's rewrite sets the header only when the request has none, and without
// it the key is the socket's address.
export function clientIp(c: Context<AppEnv>): string {
  const first = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (first) return first;
  // Widened: app.request in tests passes no bindings at all.
  const bindings = c.env as AppEnv["Bindings"] | undefined;
  return bindings?.ip ?? "unknown";
}
