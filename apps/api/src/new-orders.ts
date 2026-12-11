import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { BATCH_SIZE, bringInOrders, MAX_WAITING, ORDERS_REFUSALS } from "@relay/db/new-orders";
import type { AppEnv } from "./app-env.ts";
import { forbidden, invalid, json, unauthenticated } from "./auth/routes.ts";
import { idempotencyHeaders, KeyReused } from "./job-actions.ts";
import { JobSummary, toJob } from "./jobs.ts";

// "New orders" (roadmap 5.5): a dispatcher brings in a batch of fake same-day
// orders, unassigned. The organisation and the dispatcher come from the
// session only (ADR 0003, invariant 2).

const NewOrders = z.object({ jobs: z.array(JobSummary) }).openapi("NewOrders");

const OrdersRefused = z
  .object({
    status: z.literal("refused"),
    reason: z.enum(ORDERS_REFUSALS).openapi({
      description:
        `too_many_waiting: the day would have more than ${String(MAX_WAITING)} unassigned jobs. ` +
        "day_full: the day can take no more jobs.",
    }),
  })
  .openapi("OrdersRefused");

const newOrdersRoute = createRoute({
  method: "post",
  path: "/jobs/new-orders",
  tags: ["Jobs"],
  summary: "Bring in new orders",
  description:
    `Adds ${String(BATCH_SIZE)} made-up same-day orders, unassigned, with windows starting ` +
    "within the next hour or so. A retry with the same Idempotency-Key makes no second batch.",
  security: [{ session: [] }],
  request: { headers: idempotencyHeaders },
  responses: {
    201: json(NewOrders, "Created; the batch as it now is, soonest window first"),
    400: invalid,
    401: unauthenticated,
    403: forbidden,
    409: json(OrdersRefused, "Refused, and nothing changed"),
    422: json(KeyReused, "The Idempotency-Key was already used for something else"),
  },
});

// After registerJobRoutes, whose session check and catch-up cover /jobs/* too.
export function registerNewOrdersRoute(app: OpenAPIHono<AppEnv>, db: Database) {
  app.openapi(newOrdersRoute, async (c) => {
    const { orgId, userId } = c.get("principal");
    const result = await bringInOrders(db, orgId, {
      userId,
      key: c.req.valid("header")["idempotency-key"],
    });
    if (result.ok) return c.json({ jobs: result.jobs.map(toJob) }, 201);
    if (result.code === "key_reused") {
      return c.json({ status: "idempotency_key_reused" as const }, 422);
    }
    return c.json({ status: "refused" as const, reason: result.reason }, 409);
  });
}
