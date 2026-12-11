import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import {
  type ActionResult,
  actOnJob,
  type DispatcherAction,
  REFUSALS,
} from "@relay/db/job-actions";
import { JOB_STATUSES } from "@relay/shared/jobs";
import type { Context } from "hono";
import type { AppEnv } from "./app-env.ts";
import { forbidden, invalid, json, notFound, unauthenticated } from "./auth/routes.ts";
import { JobDetail, toJobDetail } from "./jobs.ts";

// What a dispatcher can do to a job (roadmap 5.3): assign, unassign, cancel.
// The organisation and the dispatcher come from the session only (ADR 0003,
// invariant 2). The answer is the job as it now is.

const params = z.object({ id: z.uuid() });

// Sent with every change to a job, and with a new one.
export const idempotencyHeaders = z.object({
  "idempotency-key": z.uuid().openapi({
    description:
      "A UUID made for each change and sent again when retrying it, so a retry changes " +
      "nothing and answers with the job as it now is. Remembered for a day.",
  }),
});

const AssignBody = z.object({ driverId: z.uuid() }).openapi("AssignJob");

export const ActionRefused = z
  .object({
    status: z.literal("refused"),
    reason: z.enum(REFUSALS).openapi({
      description:
        "invalid_from_status: the job's status does not allow it. driver_not_on_shift: the " +
        "driver has no shift on the job's day. no_time_left: the driver's shift has no time " +
        "for another stop.",
    }),
    jobStatus: z.enum(JOB_STATUSES).openapi({ description: "The job's status now" }),
  })
  .openapi("ActionRefused");

export const KeyReused = z
  .object({ status: z.literal("idempotency_key_reused") })
  .openapi("IdempotencyKeyReused");

const responses = {
  200: json(JobDetail, "Done; the job as it now is"),
  400: invalid,
  401: unauthenticated,
  403: forbidden,
  409: json(ActionRefused, "Refused, and nothing changed"),
  422: json(KeyReused, "The Idempotency-Key was already used for a different change"),
};

const common = { method: "post" as const, tags: ["Jobs"], security: [{ session: [] }] };

const assignRoute = createRoute({
  ...common,
  path: "/jobs/{id}/assign",
  summary: "Assign a job",
  description:
    "Gives an unassigned job to a driver on shift on the job's day, at the end of their " +
    "remaining stops.",
  request: {
    params,
    headers: idempotencyHeaders,
    body: { content: { "application/json": { schema: AssignBody } }, required: true },
  },
  responses: {
    ...responses,
    404: notFound("No job with this id, or no driver with driverId, in your organisation"),
  },
});

const unassignRoute = createRoute({
  ...common,
  path: "/jobs/{id}/unassign",
  summary: "Unassign a job",
  description: "Takes a job off its driver, before it is picked up.",
  request: { params, headers: idempotencyHeaders },
  responses: { ...responses, 404: notFound("No job with this id in your organisation") },
});

const cancelRoute = createRoute({
  ...common,
  path: "/jobs/{id}/cancel",
  summary: "Cancel a job",
  description: "Cancels a job, before it is picked up.",
  request: { params, headers: idempotencyHeaders },
  responses: { ...responses, 404: notFound("No job with this id in your organisation") },
});

function answer(c: Context<AppEnv>, result: ActionResult) {
  if (result.ok) return c.json(toJobDetail(result.job), 200);
  switch (result.code) {
    case "not_found":
      return c.json({ status: "not_found" as const }, 404);
    case "key_reused":
      return c.json({ status: "idempotency_key_reused" as const }, 422);
    case "refused":
      return c.json(
        { status: "refused" as const, reason: result.reason, jobStatus: result.jobStatus },
        409,
      );
  }
}

// After registerJobRoutes, whose session check and catch-up cover /jobs/*.
export function registerJobActionRoutes(app: OpenAPIHono<AppEnv>, db: Database) {
  async function act(
    c: Context<AppEnv>,
    jobId: string,
    sent: z.infer<typeof idempotencyHeaders>,
    action: DispatcherAction,
  ) {
    const { orgId, userId } = c.get("principal");
    const key = sent["idempotency-key"];
    return answer(c, await actOnJob(db, orgId, { jobId, action, userId, key }));
  }

  app.openapi(assignRoute, async (c) => {
    const { driverId } = c.req.valid("json");
    const { id } = c.req.valid("param");
    return act(c, id, c.req.valid("header"), { type: "assign", driverId });
  });

  app.openapi(unassignRoute, async (c) => {
    const { id } = c.req.valid("param");
    return act(c, id, c.req.valid("header"), { type: "unassign" });
  });

  app.openapi(cancelRoute, async (c) => {
    const { id } = c.req.valid("param");
    return act(c, id, c.req.valid("header"), { type: "cancel" });
  });
}
