import { MIN_SPEED } from "@relay/sim/clock";
import { sql } from "drizzle-orm";
import type { Database, Db } from "../client.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { depot, driver, job, jobEvent, shift, simClock, vehicle } from "../schema/index.ts";
import { lockClock } from "../sim/clock.ts";
import type { SeedPlan } from "./plan.ts";

// Writes a seed plan into one organisation, replacing its fleet and jobs, in
// one transaction: each job and its events land together (invariant 4), and a
// failure leaves the organisation as it was. Reseeding with the same plan
// gives the same content; only ids and tracking tokens are new. The org's
// clock is put back to the plan's time at speed 1 (ADR 0005, The seed).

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

// Tells the planner about the rows just written, before thousands more are
// checked against them. If autovacuum visits a table while its rows are still
// uncommitted it records none, and each foreign key check then reads the whole
// table: minutes instead of seconds. ANALYZE counts this transaction's rows,
// and its lock keeps autovacuum off the table until the seed commits.
async function refreshStatistics(tx: Database, table: typeof job | typeof shift) {
  await tx.execute(sql`analyze ${table}`);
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
    // Holding the clock row makes an advance of this org wait for the reseed,
    // or the reseed wait for an advance already running (ADR 0005, G1).
    await lockClock(tx, orgId, plan.now);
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
    await refreshStatistics(tx, shift);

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
    await refreshStatistics(tx, job);

    const events = jobs.flatMap(({ row, events: history }) =>
      history.map((event) => ({
        ...event,
        orgId,
        jobId: row.id,
        actorUserId: event.actor === "dispatcher" ? dispatcherUserId : null,
      })),
    );
    await insertAll(events, (batch) => tx.insert(jobEvent).values(batch));

    // Simulated now is the wall clock again, and nothing has been advanced.
    await tx
      .update(simClock)
      .set({
        anchorSimAt: plan.now,
        anchorWallAt: plan.now,
        speed: MIN_SPEED,
        advancedTo: null,
        advancedAt: null,
      })
      .where(inOrg(simClock.orgId, orgId));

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

// VACUUM ANALYZE on the tables a reseed rewrites, so the rows it deleted are
// reused by the next one instead of piling up against the free plan's 1 GB,
// and the planner sees the new rows (ADR 0004). VACUUM cannot run inside a
// transaction, so this takes the database, not a transaction.
export async function vacuumSeed(db: Db): Promise<void> {
  await db.execute(
    sql`vacuum analyze ${depot}, ${driver}, ${vehicle}, ${shift}, ${job}, ${jobEvent}`,
  );
}
