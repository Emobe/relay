import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { type Check, withTimeout } from "./checks.ts";

export interface Checks {
  database: Check;
  redis: Check;
}

const CheckStatus = z.enum(["up", "down"]);

const HealthResponse = z.object({ status: z.literal("ok") }).openapi("Health");

const ReadyResponse = z
  .object({
    status: z.enum(["ready", "not_ready"]),
    checks: z.object({ database: CheckStatus, redis: CheckStatus }),
  })
  .openapi("Ready");

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  tags: ["System"],
  summary: "Liveness",
  description: "The process is up. Touches no dependency.",
  responses: {
    200: {
      content: { "application/json": { schema: HealthResponse } },
      description: "The API process is running",
    },
  },
});

const readyRoute = createRoute({
  method: "get",
  path: "/ready",
  tags: ["System"],
  summary: "Readiness",
  description: "Checks the database and Redis, each with a 2 second timeout.",
  responses: {
    200: {
      content: { "application/json": { schema: ReadyResponse } },
      description: "Every dependency answered",
    },
    503: {
      content: { "application/json": { schema: ReadyResponse } },
      description: "At least one dependency is down",
    },
  },
});

// Logs the reason on the server only. The response says up or down and nothing
// more, so no connection detail leaks (invariant 8).
async function probe(name: string, check: Check): Promise<z.infer<typeof CheckStatus>> {
  try {
    await withTimeout(check);
    return "up";
  } catch (error) {
    console.error(`readiness: ${name} is down:`, error instanceof Error ? error.message : error);
    return "down";
  }
}

export function createApp(checks: Checks) {
  const app = new OpenAPIHono();

  app.openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200));

  app.openapi(readyRoute, async (c) => {
    const [database, redis] = await Promise.all([
      probe("database", checks.database),
      probe("redis", checks.redis),
    ]);
    const ready = database === "up" && redis === "up";
    const body = {
      status: ready ? ("ready" as const) : ("not_ready" as const),
      checks: { database, redis },
    };
    return ready ? c.json(body, 200) : c.json(body, 503);
  });

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Relay API", version: "0.1.0" },
  });

  // Relative, so the viewer still finds the spec behind the web app's /api rewrite.
  app.get("/docs", Scalar({ url: "./openapi.json", pageTitle: "Relay API" }));

  return app;
}
