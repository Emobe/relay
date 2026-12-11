import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { CREATE_REFUSALS, createJob } from "@relay/db/job-create";
import { JOB_SERVICES } from "@relay/shared/jobs";
import { DELIVERY_DISTRICTS, parsePostcode } from "@relay/sim/fake";
import type { AppEnv } from "./app-env.ts";
import { forbidden, invalid, json, unauthenticated } from "./auth/routes.ts";
import { idempotencyHeaders, KeyReused } from "./job-actions.ts";
import { JobDetail, toJobDetail } from "./jobs.ts";

// A dispatcher creates one job (roadmap 5.4). The organisation and the
// dispatcher come from the session only (ADR 0003, invariant 2).

// One line of text, with no control characters.
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !/\p{Cc}/u.test(text));

const Postcode = z
  .string()
  .max(20)
  .transform((text, ctx) => {
    const postcode = parsePostcode(text);
    if (postcode !== undefined) return postcode;
    ctx.addIssue({ code: "custom", message: "not a postcode we deliver to" });
    return z.NEVER;
  })
  .openapi({
    type: "string",
    description: `A postcode in ${DELIVERY_DISTRICTS.join(", ")}`,
    example: "LS6 2AB",
  });

const CreateBody = z
  .object({
    service: z.enum(JOB_SERVICES),
    windowStartsAt: z.iso.datetime().openapi({
      description:
        "When the delivery window starts, today or tomorrow in Leeds by the organisation's " +
        "clock, and at most 15 minutes ago. It lasts 2 hours for same_day, 4 for standard.",
    }),
    customerName: line(100),
    address: line(200),
    postcode: Postcode,
  })
  .openapi("CreateJob");

const CreateRefused = z
  .object({
    status: z.literal("refused"),
    reason: z.enum(CREATE_REFUSALS).openapi({
      description:
        "window_passed: the window started over 15 minutes ago, or before today. " +
        "too_far_ahead: it starts after tomorrow. day_full: the day can take no more jobs.",
    }),
  })
  .openapi("CreateRefused");

const createJobRoute = createRoute({
  method: "post",
  path: "/jobs",
  tags: ["Jobs"],
  summary: "Create a job",
  description: "Adds an unassigned job. A retry with the same Idempotency-Key makes no second one.",
  security: [{ session: [] }],
  request: {
    headers: idempotencyHeaders,
    body: { content: { "application/json": { schema: CreateBody } }, required: true },
  },
  responses: {
    201: json(JobDetail, "Created; the job as it now is"),
    400: invalid,
    401: unauthenticated,
    403: forbidden,
    409: json(CreateRefused, "Refused, and nothing changed"),
    422: json(KeyReused, "The Idempotency-Key was already used for something else"),
  },
});

// After registerJobRoutes, whose session check and catch-up cover /jobs too.
export function registerJobCreateRoute(app: OpenAPIHono<AppEnv>, db: Database) {
  app.openapi(createJobRoute, async (c) => {
    const { orgId, userId } = c.get("principal");
    const { windowStartsAt, ...fields } = c.req.valid("json");
    const result = await createJob(db, orgId, {
      job: { ...fields, windowStartsAt: new Date(windowStartsAt) },
      userId,
      key: c.req.valid("header")["idempotency-key"],
    });
    if (result.ok) return c.json(toJobDetail(result.job), 201);
    if (result.code === "key_reused") {
      return c.json({ status: "idempotency_key_reused" as const }, 422);
    }
    return c.json({ status: "refused" as const, reason: result.reason }, 409);
  });
}
