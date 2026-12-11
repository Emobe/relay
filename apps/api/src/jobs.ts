import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { findJob, type JobDetail as JobDetailRow } from "@relay/db/job-detail";
import { type JobKey, type JobSummary as JobRow, listJobs, TODAY } from "@relay/db/job-list";
import {
  ACTORS,
  FAILURE_REASONS,
  JOB_EVENT_TYPES,
  JOB_SERVICES,
  JOB_STATUSES,
} from "@relay/shared/jobs";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./auth/accounts.ts";
import { invalid, json, notFound, unauthenticated } from "./auth/routes.ts";
import { requireSession } from "./auth/session.ts";
import { type CatchUp, catchUpOrg } from "./catch-up.ts";

// The signed-in user's organisation's jobs (roadmap 5.1, 5.2). The organisation
// comes from the session only (ADR 0003, invariant 2), and the simulation is
// caught up first, so the jobs show as they are now (ADR 0005).

const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

const StatusList = z
  .string()
  .regex(new RegExp(`^(${JOB_STATUSES.join("|")})(,(${JOB_STATUSES.join("|")}))*$`))
  .openapi({
    description: `One or more of ${JOB_STATUSES.join(", ")}, separated by commas. created is unassigned.`,
    example: "assigned,picked_up",
  });

const ListQuery = z.object({
  status: StatusList.optional(),
  driverId: z.uuid().optional().openapi({ description: "Only this driver's jobs" }),
  day: z
    .union([z.literal(TODAY), z.iso.date()])
    .optional()
    .openapi({
      description:
        "A date in Leeds (YYYY-MM-DD), or today for the organisation's simulated day. " +
        "Every day when left out.",
      example: TODAY,
    }),
  search: z.string().trim().min(1).max(100).optional().openapi({
    description: "Part of a reference, postcode or customer name, in any case",
  }),
  cursor: z.string().max(200).optional().openapi({
    description: "nextCursor from the previous page",
  }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .openapi({
      description: `Jobs per page, at most ${String(MAX_LIMIT)}`,
    }),
});

const JobDriver = z.object({ id: z.uuid(), name: z.string() }).openapi("JobDriver");

export const JobSummary = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    customerName: z.string(),
    address: z.string(),
    postcode: z.string(),
    service: z.enum(JOB_SERVICES),
    day: z.iso.date().openapi({ description: "The date in Leeds on which the window starts" }),
    windowStartsAt: z.iso.datetime(),
    windowEndsAt: z.iso.datetime(),
    status: z.enum(JOB_STATUSES),
    failureReason: z.enum(FAILURE_REASONS).nullable(),
    scheduledStopAt: z.iso.datetime().nullable(),
    driver: JobDriver.nullable(),
  })
  .openapi("JobSummary");

const JobList = z
  .object({
    jobs: z.array(JobSummary),
    nextCursor: z.string().nullable().openapi({ description: "null on the last page" }),
  })
  .openapi("JobList");

const ProofOfDelivery = z
  .object({
    recipientName: z.string(),
    signature: z.string().openapi({
      description: "The path data (d) of an SVG path in a 200 by 60 box",
      example: "M10 17 L46 38 L82 10",
    }),
  })
  .openapi("ProofOfDelivery");

const JobEvent = z
  .object({
    type: z.enum(JOB_EVENT_TYPES),
    occurredAt: z.iso.datetime(),
    actor: z.enum(ACTORS).openapi({ description: "system is the simulation" }),
    dispatcherName: z.string().nullable().openapi({
      description: "Who did it, when the actor is a dispatcher",
    }),
    failureReason: z.enum(FAILURE_REASONS).nullable(),
  })
  .openapi("JobEvent");

export const JobDetail = JobSummary.extend({
  proofOfDelivery: ProofOfDelivery.nullable().openapi({
    description: "Only on a delivered job",
  }),
  events: z.array(JobEvent).openapi({ description: "Everything that happened, oldest first" }),
}).openapi("JobDetail");

const listRoute = createRoute({
  method: "get",
  path: "/jobs",
  tags: ["Jobs"],
  summary: "List jobs",
  description:
    "The signed-in user's organisation's jobs, newest day first, then by window start. " +
    "Filters combine. Pass nextCursor back as cursor for the next page.",
  security: [{ session: [] }],
  request: { query: ListQuery },
  responses: {
    200: json(JobList, "A page of jobs"),
    400: invalid,
    401: unauthenticated,
    404: notFound("driverId names no driver in your organisation"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/jobs/{id}",
  tags: ["Jobs"],
  summary: "Get a job",
  description:
    "One job of the signed-in user's organisation, with its history and proof of delivery.",
  security: [{ session: [] }],
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: json(JobDetail, "The job"),
    400: invalid,
    401: unauthenticated,
    404: notFound("No job with this id in your organisation"),
  },
});

const Cursor = z.object({ day: z.iso.date(), windowStartsAt: z.iso.datetime(), id: z.uuid() });

const encodeCursor = ({ day, windowStartsAt, id }: JobKey) =>
  Buffer.from(JSON.stringify({ day, windowStartsAt: windowStartsAt.toISOString(), id })).toString(
    "base64url",
  );

// The key a cursor holds, or undefined when it is not one this API made.
function decodeCursor(cursor: string): JobKey | undefined {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  const parsed = Cursor.safeParse(value);
  if (!parsed.success) return undefined;
  return { ...parsed.data, windowStartsAt: new Date(parsed.data.windowStartsAt) };
}

// Only the public fields, picked one by one (invariant 8).
export function toJob(row: JobRow): z.infer<typeof JobSummary> {
  return {
    id: row.id,
    reference: row.reference,
    customerName: row.customerName,
    address: row.address,
    postcode: row.postcode,
    service: row.service,
    day: row.day,
    windowStartsAt: row.windowStartsAt.toISOString(),
    windowEndsAt: row.windowEndsAt.toISOString(),
    status: row.status,
    failureReason: row.failureReason,
    scheduledStopAt: row.scheduledStopAt?.toISOString() ?? null,
    driver: row.driver === null ? null : { id: row.driver.id, name: row.driver.name },
  };
}

export function toJobDetail(row: JobDetailRow): z.infer<typeof JobDetail> {
  const proof = row.proofOfDelivery;
  return {
    ...toJob(row),
    proofOfDelivery:
      proof === null ? null : { recipientName: proof.recipientName, signature: proof.signature },
    events: row.events.map((event) => ({
      type: event.type,
      occurredAt: event.occurredAt.toISOString(),
      actor: event.actor,
      dispatcherName: event.dispatcherName,
      failureReason: event.failureReason,
    })),
  };
}

const Statuses = z.array(z.enum(JOB_STATUSES));

export function registerJobRoutes(
  app: OpenAPIHono<AppEnv>,
  accounts: Accounts,
  catchUp: CatchUp,
  db: Database,
) {
  // Matches /jobs itself too.
  app.use("/jobs/*", requireSession(accounts), catchUpOrg(catchUp));

  app.openapi(listRoute, async (c) => {
    const { status, driverId, day, search, cursor, limit } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && after === undefined) {
      return c.json({ status: "invalid_request" as const, fields: ["cursor"] }, 400);
    }
    const statuses = status === undefined ? undefined : Statuses.parse(status.split(","));

    const result = await listJobs(
      db,
      c.get("principal").orgId,
      { statuses, driverId, day, search },
      { after, limit },
    );
    if (!result.found) return c.json({ status: "not_found" as const }, 404);
    const nextCursor = result.next === undefined ? null : encodeCursor(result.next);
    return c.json({ jobs: result.jobs.map(toJob), nextCursor }, 200);
  });

  app.openapi(getRoute, async (c) => {
    const row = await findJob(db, c.get("principal").orgId, c.req.valid("param").id);
    if (row === undefined) return c.json({ status: "not_found" as const }, 404);
    return c.json(toJobDetail(row), 200);
  });
}
