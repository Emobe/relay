import { type JobStatus, transition } from "@relay/shared/jobs";
import { nextStopAt } from "@relay/sim/schedule";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./client.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { depot, driver, job, shift } from "./schema/index.ts";
import { orgNow } from "./sim/clock.ts";

// The drivers to suggest for a job waiting for one (roadmap 5.6), scoped by
// the org id from the session (ADR 0003, invariant 2). A driver is available
// when assigning them the job would succeed now: on shift on the job's day,
// with time for another stop. The job would go at the end of their stops, so
// the nearest is the one whose last planned stop, or the depot if they have
// none, is closest to it. Reads only: assigning checks everything again.

export const MAX_SUGGESTIONS = 3;

export interface DriverSuggestion {
  id: string;
  name: string;
  // From the stop before to the job, in a straight line.
  distanceMetres: number;
  // When the job would be planned for.
  scheduledStopAt: Date;
}

export type Suggestions =
  // Nearest first. Empty when no driver is available.
  | { ok: true; drivers: DriverSuggestion[] }
  // The organisation has no such job.
  | { ok: false; code: "not_found" }
  // The job's status does not allow it to be assigned.
  | { ok: false; code: "not_assignable"; jobStatus: JobStatus };

// Each driver on shift on the job's day, and how far the job is from where
// they would come from.
function driversOn(db: Database, orgId: OrgId, jobId: string, day: string) {
  const lastStop = db
    .selectDistinctOn([job.driverId], { driverId: job.driverId, location: job.location })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.day, day), isNotNull(job.driverId)))
    .orderBy(job.driverId, desc(job.scheduledStopAt), desc(job.reference))
    .as("last_stop");

  return (
    db
      .select({
        id: driver.id,
        name: driver.name,
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
        // As geography, so in metres. Null for a driver with no stops in an
        // organisation with no depot.
        metres: sql<number | null>`ST_Distance(
          coalesce(${lastStop.location}, ${depot.location})::geography,
          ${job.location}::geography
        )::float8`,
      })
      .from(shift)
      .innerJoin(driver, and(eq(driver.orgId, shift.orgId), eq(driver.id, shift.driverId)))
      // The job to be assigned, beside every row.
      .innerJoin(job, inOrg(job.orgId, orgId, eq(job.id, jobId)))
      .leftJoin(lastStop, eq(lastStop.driverId, shift.driverId))
      .leftJoin(depot, eq(depot.orgId, shift.orgId))
      .where(inOrg(shift.orgId, orgId, eq(shift.day, day)))
  );
}

// Every planned stop on the day, finished or not, by driver.
async function stopsByDriver(
  db: Database,
  orgId: OrgId,
  day: string,
): Promise<ReadonlyMap<string, Date[]>> {
  const rows = await db
    .select({ driverId: job.driverId, at: job.scheduledStopAt })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.day, day), isNotNull(job.driverId)));
  const stops = new Map<string, Date[]>();
  for (const { driverId, at } of rows) {
    if (driverId === null || at === null) continue;
    stops.set(driverId, [...(stops.get(driverId) ?? []), at]);
  }
  return stops;
}

// Ties go to the driver who could be there sooner, then by id.
const nearestFirst = (a: DriverSuggestion, b: DriverSuggestion) =>
  a.distanceMetres - b.distanceMetres ||
  a.scheduledStopAt.getTime() - b.scheduledStopAt.getTime() ||
  (a.id < b.id ? -1 : 1);

export async function suggestDrivers(
  db: Database,
  orgId: OrgId,
  jobId: string,
  wallNow = new Date(),
): Promise<Suggestions> {
  const [row] = await db
    .select({ status: job.status, day: job.day })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.id, jobId)));
  if (row === undefined) return { ok: false, code: "not_found" };
  if (!transition(row.status, { type: "assign" }, "dispatcher").ok) {
    return { ok: false, code: "not_assignable", jobStatus: row.status };
  }

  const now = await orgNow(db, orgId, wallNow);
  const stops = await stopsByDriver(db, orgId, row.day);
  const drivers = (await driversOn(db, orgId, jobId, row.day))
    .flatMap(({ id, name, startsAt, endsAt, metres }): DriverSuggestion[] => {
      const scheduledStopAt = nextStopAt({ startsAt, endsAt }, stops.get(id) ?? [], now);
      if (scheduledStopAt === undefined || metres === null) return [];
      return [{ id, name, distanceMetres: metres, scheduledStopAt }];
    })
    .sort(nearestFirst)
    .slice(0, MAX_SUGGESTIONS);
  return { ok: true, drivers };
}
