import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { Scalar } from "@scalar/hono-api-reference";
import { PingState } from "@relay/shared/queue";
import { streamSSE } from "hono/streaming";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./auth/accounts.ts";
import { notFound, registerAuthRoutes, securitySchemes, unauthenticated } from "./auth/routes.ts";
import { requireSession } from "./auth/session.ts";
import type { CatchUp } from "./catch-up.ts";
import { type Check, withTimeout } from "./checks.ts";
import { registerDriverSuggestionsRoute } from "./driver-suggestions.ts";
import { streamEvents } from "./events.ts";
import { registerJobActionRoutes } from "./job-actions.ts";
import { registerJobCreateRoute } from "./job-create.ts";
import { registerJobRoutes } from "./jobs.ts";
import { registerNewOrdersRoute } from "./new-orders.ts";
import { registerMemberRoutes } from "./members.ts";
import type { Pings } from "./pings.ts";
import { requireWebOrigin } from "./origin.ts";
import type { Realtime } from "./realtime.ts";

export interface Checks {
  database: Check;
  redis: Check;
}

export interface Services {
  checks: Checks;
  pings: Pings;
  realtime: Realtime;
  accounts: Accounts;
  // Advances the signed-in org's simulation before routes that show it.
  catchUp: CatchUp;
  db: Database;
  // The browser's origin: the only one allowed to send unsafe requests.
  webOrigin: string;
  // The commit this build came from, reported on /health.
  release: string;
}

const CheckStatus = z.enum(["up", "down"]);

const HealthResponse = z
  .object({
    status: z.literal("ok"),
    release: z.string().openapi({ description: 'The commit this build came from, or "dev"' }),
  })
  .openapi("Health");

const ReadyResponse = z
  .object({
    status: z.enum(["ready", "not_ready"]),
    checks: z.object({ database: CheckStatus, redis: CheckStatus }),
  })
  .openapi("Ready");

const PingResponse = z
  .object({
    id: z.uuid(),
    state: PingState,
    enqueuedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().optional(),
  })
  .openapi("Ping");

const QueueUnavailable = z
  .object({ status: z.literal("queue_unavailable") })
  .openapi("QueueUnavailable");

const unavailable = {
  content: { "application/json": { schema: QueueUnavailable } },
  description: "Redis is unreachable, so the queue cannot be used",
};

const createPingRoute = createRoute({
  method: "post",
  path: "/ping",
  tags: ["System"],
  summary: "Enqueue a ping",
  description: "Puts one ping job on the queue for the worker to handle.",
  security: [{ session: [] }],
  responses: {
    202: {
      content: { "application/json": { schema: PingResponse } },
      description: "The ping is on the queue",
    },
    401: unauthenticated,
    503: unavailable,
  },
});

const getPingRoute = createRoute({
  method: "get",
  path: "/ping/{id}",
  tags: ["System"],
  summary: "Ping status",
  description: "Where a ping is: waiting, active, completed or failed. Pings expire after an hour.",
  security: [{ session: [] }],
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: {
      content: { "application/json": { schema: PingResponse } },
      description: "The ping's current state",
    },
    401: unauthenticated,
    404: notFound("No such ping, or it has expired"),
    503: unavailable,
  },
});

const eventsRoute = createRoute({
  method: "get",
  path: "/events",
  tags: ["System"],
  summary: "Event stream",
  security: [{ session: [] }],
  description:
    'Server-Sent Events. Sends a `heartbeat` event with data `{ "sentAt": <ISO datetime> }` ' +
    "each time the worker publishes one, about every 3 seconds. Locally, when the simulation " +
    "moves the signed-in organisation's jobs on, sends a `jobs` event with data " +
    '`{ "simulatedAt": <ISO datetime>, "jobs": [{ "id": <uuid>, "status": <job status> }] }`, ' +
    "only to that organisation's streams. A keep-alive comment goes out every 5 seconds. " +
    "Reconnect after 3 seconds if the stream drops.",
  responses: {
    200: {
      content: { "text/event-stream": { schema: z.string() } },
      description: "An open event stream",
    },
    401: unauthenticated,
  },
});

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  tags: ["System"],
  summary: "Liveness",
  description: "The process is up, and which release it runs. Touches no dependency.",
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

function queueDown(error: unknown) {
  console.error("queue: unavailable:", error instanceof Error ? error.message : error);
  return { status: "queue_unavailable" as const };
}

// Every invalid request gets the same body, naming the fields but never
// echoing what was sent.
function invalidRequest(result: { success: boolean; error?: z.ZodError }) {
  if (result.success || result.error === undefined) return undefined;
  const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
  return { status: "invalid_request" as const, fields };
}

export function createApp({
  checks,
  pings,
  realtime,
  accounts,
  catchUp,
  db,
  webOrigin,
  release,
}: Services) {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      const body = invalidRequest(result);
      if (body !== undefined) return c.json(body, 400);
    },
  });

  app.use(requireWebOrigin(webOrigin));
  app.openAPIRegistry.registerComponent("securitySchemes", "session", securitySchemes.session);

  app.openapi(healthRoute, (c) => c.json({ status: "ok" as const, release }, 200));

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

  // Pings are system jobs on one queue, not business records, so they are not
  // org-scoped. Registered before the handlers, so it runs ahead of them.
  app.use("/ping", requireSession(accounts));
  app.use("/ping/*", requireSession(accounts));

  app.openapi(createPingRoute, async (c) => {
    try {
      return c.json(await pings.enqueue(), 202);
    } catch (error) {
      return c.json(queueDown(error), 503);
    }
  });

  app.openapi(getPingRoute, async (c) => {
    let ping;
    try {
      ping = await pings.get(c.req.valid("param").id);
    } catch (error) {
      return c.json(queueDown(error), 503);
    }
    if (ping === undefined) return c.json({ status: "not_found" as const }, 404);
    return c.json(ping, 200);
  });

  // A stream cannot be a typed JSON response, so the route is documented in the
  // spec and served by a plain handler.
  app.openAPIRegistry.registerPath(eventsRoute);
  app.get("/events", requireSession(accounts), (c) => {
    const { orgId } = c.get("principal");
    const res = streamSSE(c, (stream) => streamEvents(stream, realtime, orgId));
    // no-transform keeps compression from buffering the stream, and
    // X-Accel-Buffering does the same for nginx-style proxies.
    res.headers.set("Cache-Control", "no-cache, no-transform");
    res.headers.set("X-Accel-Buffering", "no");
    return res;
  });

  registerAuthRoutes(app, accounts, catchUp);
  registerMemberRoutes(app, accounts, db);
  registerJobRoutes(app, accounts, catchUp, db);
  registerJobCreateRoute(app, db);
  registerNewOrdersRoute(app, db);
  registerJobActionRoutes(app, db);
  registerDriverSuggestionsRoute(app, db);

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: { title: "Relay API", version: "0.1.0" },
  });

  // Relative, so the viewer still finds the spec behind the web app's /api rewrite.
  app.get("/docs", Scalar({ url: "./openapi.json", pageTitle: "Relay API" }));

  return app;
}
