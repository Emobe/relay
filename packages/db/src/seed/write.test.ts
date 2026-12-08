import { describe, expect, test } from "bun:test";
import { loadRoutes } from "@relay/sim/routes";
import { asc, count, eq, sql } from "drizzle-orm";
import { createDb, type Database } from "../client.ts";
import { env } from "../env.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { depot, driver, job, jobEvent, shift, vehicle } from "../schema/index.ts";
import { TRACKING_TOKEN_PATTERN } from "../schema/jobs.ts";
import { createOrg, refusal, testDb, withRollback } from "../testing/index.ts";
import { planSeed } from "./plan.ts";
import { seedOrg, vacuumSeed } from "./write.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const TODAY = "2026-12-02";
const routes = await loadRoutes();
const small = planSeed({ today: TODAY, routes, historyDays: 2 });

// What the org holds, without ids, tokens or write times: what a reseed must
// give back unchanged.
async function contentOf(db: Database, orgId: OrgId) {
  const drivers = await db.select().from(driver).where(inOrg(driver.orgId, orgId));
  const nameOf = new Map(drivers.map((row) => [row.id, row.name]));
  const jobs = await db
    .select({
      reference: job.reference,
      customerName: job.customerName,
      address: job.address,
      postcode: job.postcode,
      location: job.location,
      service: job.service,
      day: job.day,
      windowStartsAt: job.windowStartsAt,
      windowEndsAt: job.windowEndsAt,
      status: job.status,
      failureReason: job.failureReason,
      driverId: job.driverId,
      scheduledStopAt: job.scheduledStopAt,
      podRecipientName: job.podRecipientName,
      podSignature: job.podSignature,
      createdAt: job.createdAt,
    })
    .from(job)
    .where(inOrg(job.orgId, orgId))
    .orderBy(asc(job.reference));
  const events = await db
    .select({
      reference: job.reference,
      type: jobEvent.type,
      actor: jobEvent.actor,
      failureReason: jobEvent.failureReason,
      occurredAt: jobEvent.occurredAt,
    })
    .from(jobEvent)
    .innerJoin(job, eq(job.id, jobEvent.jobId))
    .where(inOrg(jobEvent.orgId, orgId))
    .orderBy(asc(job.reference), asc(jobEvent.occurredAt), asc(jobEvent.type));
  return {
    drivers: drivers.map((row) => row.name).sort(),
    jobs: jobs.map(({ driverId, ...rest }) => ({
      ...rest,
      driver: driverId === null ? null : nameOf.get(driverId),
    })),
    events,
  };
}

describe("seedOrg", () => {
  test("writes the whole plan, 90 days and today, past every database check", async () => {
    const full = planSeed({ today: TODAY, routes });
    // Postgres keeps each foreign key check's plan per connection. The shared
    // test pool made those plans while the tables held a row or two, so they
    // scan whole tables, and on an empty database (as in CI) the full plan's
    // checks then take minutes. A connection of its own plans them against
    // the rows this write puts in, as db:seed's fresh process does.
    const own = createDb(env.DATABASE_URL);
    try {
      await withRollback(async (tx) => {
        const { orgId, userId } = await createOrg(tx, { name: "Northline" });
        const counts = await seedOrg(tx, orgId, full, userId);
        expect(counts.jobs).toBe(full.jobs.length);
        expect(counts.shifts).toBe(full.shifts.length);
        const [jobs] = await tx.select({ n: count() }).from(job).where(inOrg(job.orgId, orgId));
        const [events] = await tx
          .select({ n: count() })
          .from(jobEvent)
          .where(inOrg(jobEvent.orgId, orgId));
        expect(jobs?.n).toBe(full.jobs.length);
        expect(events?.n).toBe(counts.events);
        const dispatcherEvents = await tx
          .select({ user: jobEvent.actorUserId })
          .from(jobEvent)
          .where(inOrg(jobEvent.orgId, orgId, eq(jobEvent.actor, "dispatcher")));
        expect(dispatcherEvents.every((row) => row.user === userId)).toBe(true);
      }, own.db);
    } finally {
      await own.close();
    }
  }, 30_000);

  test("reseeding replaces the data with the same content and new tracking tokens", async () => {
    await withRollback(async (tx) => {
      const { orgId, userId } = await createOrg(tx, { name: "Northline" });
      await seedOrg(tx, orgId, small, userId);
      const first = await contentOf(tx, orgId);
      const tokens = await tx
        .select({ token: job.trackingToken })
        .from(job)
        .where(inOrg(job.orgId, orgId));
      await seedOrg(tx, orgId, small, userId);
      expect(await contentOf(tx, orgId)).toEqual(first);
      expect(first.jobs).toHaveLength(small.jobs.length);

      const again = await tx
        .select({ token: job.trackingToken })
        .from(job)
        .where(inOrg(job.orgId, orgId));
      const before = new Set(tokens.map((row) => row.token));
      for (const { token } of again) {
        expect(token).toMatch(new RegExp(TRACKING_TOKEN_PATTERN));
        expect(before.has(token)).toBe(false);
      }
      for (const table of [depot, vehicle, shift]) {
        const rows = await tx.select({ n: count() }).from(table).where(inOrg(table.orgId, orgId));
        expect(rows[0]?.n).toBe(table === depot ? 1 : table === vehicle ? 12 : small.shifts.length);
      }
    });
  }, 30_000);

  test("seeding one organisation leaves another as it was", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });
      await seedOrg(tx, beta.orgId, small, beta.userId);
      const betaJobs = await tx
        .select({ id: job.id, token: job.trackingToken })
        .from(job)
        .where(inOrg(job.orgId, beta.orgId))
        .orderBy(asc(job.id));
      const betaDrivers = await tx
        .select({ id: driver.id })
        .from(driver)
        .where(inOrg(driver.orgId, beta.orgId))
        .orderBy(asc(driver.id));

      await seedOrg(tx, alpha.orgId, small, alpha.userId);
      await seedOrg(tx, alpha.orgId, small, alpha.userId);

      expect(
        await tx
          .select({ id: job.id, token: job.trackingToken })
          .from(job)
          .where(inOrg(job.orgId, beta.orgId))
          .orderBy(asc(job.id)),
      ).toEqual(betaJobs);
      expect(
        await tx
          .select({ id: driver.id })
          .from(driver)
          .where(inOrg(driver.orgId, beta.orgId))
          .orderBy(asc(driver.id)),
      ).toEqual(betaDrivers);
    });
  }, 30_000);

  test("a refused write leaves the organisation as it was", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });
      await seedOrg(tx, alpha.orgId, small, alpha.userId);
      const before = await contentOf(tx, alpha.orgId);
      // Beta's dispatcher is not a member of Alpha, so the first assign event
      // is refused after the old data was deleted.
      expect(await refusal(tx, (db) => seedOrg(db, alpha.orgId, small, beta.userId))).toBeDefined();
      expect(await contentOf(tx, alpha.orgId)).toEqual(before);
    });
  }, 30_000);
});

describe("vacuumSeed", () => {
  test("vacuums and analyses every table a reseed rewrites", async () => {
    const started = new Date();
    await vacuumSeed(testDb.db);
    const tables = ["depot", "driver", "vehicle", "shift", "job", "job_event"];
    const rows = await testDb.db.execute<{
      name: string;
      vacuumed: Date | null;
      analysed: Date | null;
    }>(
      sql`select relname as name, last_vacuum as vacuumed, last_analyze as analysed
          from pg_stat_user_tables where relname in ${tables}`,
    );
    expect(rows.map((row) => row.name).sort()).toEqual([...tables].sort());
    for (const row of rows) {
      expect(new Date(row.vacuumed ?? 0).getTime()).toBeGreaterThanOrEqual(
        started.getTime() - 1000,
      );
      expect(new Date(row.analysed ?? 0).getTime()).toBeGreaterThanOrEqual(
        started.getTime() - 1000,
      );
    }
  });
});
