import { sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { depot, driver, job, jobEvent, shift, vehicle } from "../schema/index.ts";
import type { SeedPlan } from "./plan.ts";

// Writes a seed plan into one organisation, replacing its fleet and jobs, in
// one transaction: each job and its events land together (invariant 4), and a
// failure leaves the organisation as it was. Reseeding with the same plan
// gives the same content; only ids and tracking tokens are new.

// Rows per insert. postgres.js sends at most 65535 parameters per query, and
// a job has 18 columns.
const BATCH = 1000;

export interface SeedCounts {
  drivers: number;
  vehicles: number;
  shifts: number;
  jobs: number;
  events: number;
}

async function insertAll<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>) {
  for (let start = 0; start < rows.length; start += BATCH) {
    await insert(rows.slice(start, start + BATCH));
  }
}

// dispatcherUserId is the member recorded as making the dispatcher's moves
// (assign, cancel): a user in orgId.
export async function seedOrg(
  db: Database,
  orgId: OrgId,
  plan: SeedPlan,
  dispatcherUserId: string,
): Promise<SeedCounts> {
  return db.transaction(async (tx) => {
    // Deleting a job removes its events; drivers and vans go after the shifts
    // and jobs that reference them.
    await tx.delete(job).where(inOrg(job.orgId, orgId));
    await tx.delete(shift).where(inOrg(shift.orgId, orgId));
    await tx.delete(driver).where(inOrg(driver.orgId, orgId));
    await tx.delete(vehicle).where(inOrg(vehicle.orgId, orgId));
    await tx.delete(depot).where(inOrg(depot.orgId, orgId));

    await tx.insert(depot).values({ orgId, ...plan.depot });

    const vans = plan.vans.map((van) => ({
      ...van,
      driverId: crypto.randomUUID(),
      vehicleId: crypto.randomUUID(),
    }));
    const vanAt = (index: number) => {
      const van = vans[index];
      if (van === undefined) throw new RangeError(`no van ${String(index)} in the plan`);
      return van;
    };
    await tx
      .insert(driver)
      .values(vans.map((van) => ({ id: van.driverId, orgId, name: van.driverName })));
    await tx
      .insert(vehicle)
      .values(vans.map((van) => ({ id: van.vehicleId, orgId, registration: van.registration })));

    await insertAll(
      plan.shifts.map(({ van, ...times }) => ({
        orgId,
        driverId: vanAt(van).driverId,
        vehicleId: vanAt(van).vehicleId,
        ...times,
      })),
      (batch) => tx.insert(shift).values(batch),
    );

    const jobs = plan.jobs.map(({ van, events, ...fields }) => ({
      row: {
        ...fields,
        id: crypto.randomUUID(),
        orgId,
        driverId: van === null ? null : vanAt(van).driverId,
      },
      events,
    }));
    await insertAll(
      jobs.map(({ row }) => row),
      (batch) => tx.insert(job).values(batch),
    );

    const events = jobs.flatMap(({ row, events: history }) =>
      history.map((event) => ({
        ...event,
        orgId,
        jobId: row.id,
        actorUserId: event.actor === "dispatcher" ? dispatcherUserId : null,
      })),
    );
    await insertAll(events, (batch) => tx.insert(jobEvent).values(batch));

    return {
      drivers: vans.length,
      vehicles: vans.length,
      shifts: plan.shifts.length,
      jobs: jobs.length,
      events: events.length,
    };
  });
}

// The whole database's size on disk, in bytes, to check against the free
// Postgres plan's 1 GB (ADR 0001).
export async function databaseBytes(db: Database): Promise<number> {
  const [row] = await db.execute<{ bytes: string }>(
    sql`select pg_database_size(current_database()) as bytes`,
  );
  return Number(row?.bytes ?? 0);
}
