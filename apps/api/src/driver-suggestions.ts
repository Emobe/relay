import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@relay/db/client";
import { MAX_SUGGESTIONS, suggestDrivers } from "@relay/db/driver-suggestions";
import type { AppEnv } from "./app-env.ts";
import { invalid, json, notFound, unauthenticated } from "./auth/routes.ts";
import { ActionRefused } from "./job-actions.ts";

// "Suggest driver" (roadmap 5.6): the nearest available drivers for a job
// waiting for one. The organisation comes from the session only (ADR 0003,
// invariant 2). It assigns nothing.

const SuggestedDriver = z
  .object({
    id: z.uuid(),
    name: z.string(),
    distanceMetres: z
      .number()
      .int()
      .openapi({
        description:
          "From the driver's last planned stop that day, or the depot if they have none, to " +
          "the job, in a straight line",
      }),
    scheduledStopAt: z.iso.datetime().openapi({
      description:
        "When the job would be planned for if assigned now. It may be outside the job's window.",
    }),
  })
  .openapi("SuggestedDriver");

const SuggestedDrivers = z
  .object({ drivers: z.array(SuggestedDriver).max(MAX_SUGGESTIONS) })
  .openapi("SuggestedDrivers");

const suggestRoute = createRoute({
  method: "get",
  path: "/jobs/{id}/suggested-drivers",
  tags: ["Jobs"],
  summary: "Suggest drivers for a job",
  description:
    `The ${String(MAX_SUGGESTIONS)} nearest available drivers for an unassigned job, nearest ` +
    "first: those on shift on its day with time for another stop. Fewer, or none, when fewer " +
    "are available.",
  security: [{ session: [] }],
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: json(SuggestedDrivers, "The drivers, nearest first"),
    400: invalid,
    401: unauthenticated,
    404: notFound("No job with this id in your organisation"),
    409: json(ActionRefused, "The job is not waiting for a driver (invalid_from_status)"),
  },
});

// After registerJobRoutes, whose session check and catch-up cover /jobs/*.
export function registerDriverSuggestionsRoute(app: OpenAPIHono<AppEnv>, db: Database) {
  app.openapi(suggestRoute, async (c) => {
    const result = await suggestDrivers(db, c.get("principal").orgId, c.req.valid("param").id);
    if (result.ok) {
      // Only the public fields, picked one by one (invariant 8).
      const drivers = result.drivers.map(({ id, name, distanceMetres, scheduledStopAt }) => ({
        id,
        name,
        distanceMetres: Math.round(distanceMetres),
        scheduledStopAt: scheduledStopAt.toISOString(),
      }));
      return c.json({ drivers }, 200);
    }
    if (result.code === "not_found") return c.json({ status: "not_found" as const }, 404);
    return c.json(
      {
        status: "refused" as const,
        reason: "invalid_from_status" as const,
        jobStatus: result.jobStatus,
      },
      409,
    );
  });
}
