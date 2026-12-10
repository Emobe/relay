import { describe, expect, test } from "bun:test";
import { stopDraw } from "@relay/sim/outcome";
import { SEED } from "@relay/sim/random";
import { loadRoutes } from "@relay/sim/routes";
import { stateAt, vanDay } from "@relay/sim/van-day";
import { asc, count, eq, inArray, lt } from "drizzle-orm";
import type { Database } from "../client.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { job, jobEvent, organization, simClock, user } from "../schema/index.ts";
import {
  createJob,
  createJobEvent,
  createOrg,
  createShift,
  createVehicle,
  DAY,
  onVan,
  STARTS_AT,
  STATION,
  type TestOrg,
  testDb,
  withRollback,
} from "../testing/index.ts";
import { advanceOrg, applyChanges } from "./advance.ts";
import { planSeed } from "../seed/plan.ts";
import { seedOrg } from "../seed/write.ts";
import { clockedOrgs, orgNow } from "./clock.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const CUSTOMER = "Test Customer";
const REGISTRATION = "NL-T1";
const ASSIGNED_AT = new Date("2026-12-02T06:00:00Z");
const at = (time: string) => new Date(`${DAY}T${time}Z`);

// A reference the core fails, so every run covers a failure and its reason.
const FAILING = Array.from({ length: 1000 }, (_, i) => `T-F${String(i)}`).find(
  (reference) => stopDraw(SEED, reference, CUSTOMER).outcome.type === "fail",
);
if (FAILING === undefined) throw new Error("no failing reference in the first 1000");

const STOPS = [
  { reference: "T-1", scheduledAt: at("08:00:00") },
  { reference: "T-2", scheduledAt: at("08:30:00") },
  { reference: FAILING, scheduledAt: at("09:00:00") },
  { reference: "T-4", scheduledAt: at("09:30:00") },
  { reference: "T-5", scheduledAt: at("10:00:00") },
];

interface Stop {
  reference: string;
  scheduledAt: Date;
  assignedAt?: Date;
}

// A job on the van, created by the system and assigned by the dispatcher.
async function addStop(db: Database, org: TestOrg, driverId: string, stop: Stop) {
  const assignedAt = stop.assignedAt ?? ASSIGNED_AT;
  const row = await createJob(db, {
    orgId: org.orgId,
    ...onVan(driverId),
    reference: stop.reference,
    scheduledStopAt: stop.scheduledAt,
  });
  const created = new Date(assignedAt.getTime() - 60_000);
  await createJobEvent(db, { orgId: org.orgId, jobId: row.id, occurredAt: created });
  await createJobEvent(db, {
    orgId: org.orgId,
    jobId: row.id,
    type: "assign",
    actor: "dispatcher",
    actorUserId: org.userId,
    occurredAt: assignedAt,
  });
  return row;
}

// An org with one van on shift on DAY from 07:00, and the given stops.
async function vanWith(db: Database, stops: readonly Stop[] = STOPS) {
  const org = await createOrg(db);
  const van = await createVehicle(db, { orgId: org.orgId, registration: REGISTRATION });
  const shiftRow = await createShift(db, { orgId: org.orgId, vehicleId: van.id });
  for (const stop of stops) await addStop(db, org, shiftRow.driverId, stop);
  return { org, driverId: shiftRow.driverId };
}

// What the pure core says about the stops at a time.
function expected(stops: readonly Stop[], time: Date) {
  const day = vanDay(
    { registration: REGISTRATION, day: DAY, startsAt: STARTS_AT },
    stops.map((stop) => ({
      reference: stop.reference,
      customerName: CUSTOMER,
      location: STATION,
      scheduledAt: stop.scheduledAt,
      assignedAt: stop.assignedAt ?? ASSIGNED_AT,
    })),
  );
  return stateAt(day, time);
}

async function jobsOf(db: Database, orgId: OrgId) {
  return db
    .select({
      reference: job.reference,
      status: job.status,
      failureReason: job.failureReason,
      podRecipientName: job.podRecipientName,
      podSignature: job.podSignature,
    })
    .from(job)
    .where(inOrg(job.orgId, orgId))
    .orderBy(asc(job.reference));
}

async function eventsOf(db: Database, orgId: OrgId) {
  return db
    .select({
      reference: job.reference,
      type: jobEvent.type,
      failureReason: jobEvent.failureReason,
      actor: jobEvent.actor,
      actorUserId: jobEvent.actorUserId,
      occurredAt: jobEvent.occurredAt,
    })
    .from(jobEvent)
    .innerJoin(job, eq(job.id, jobEvent.jobId))
    .where(inOrg(jobEvent.orgId, orgId))
    .orderBy(asc(job.reference), asc(jobEvent.occurredAt), asc(jobEvent.type));
}

async function clockOf(db: Database, orgId: OrgId) {
  const [clock] = await db.select().from(simClock).where(inOrg(simClock.orgId, orgId));
  return clock;
}

describe("advanceOrg", () => {
  test("on first use creates the org's clock at the wall clock, speed 1", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx, []);
      const wallNow = at("09:10:00");
      const result = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow });

      expect(result).toEqual({ skipped: false, simulatedAt: wallNow, changes: [] });
      expect(await clockOf(tx, org.orgId)).toMatchObject({
        anchorSimAt: wallNow,
        anchorWallAt: wallNow,
        speed: 1,
        advancedTo: wallNow,
        advancedAt: wallNow,
      });
    });
  });

  test("writes the core's moves as the system, with its times, reasons and proof", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      const now = at("09:10:00");
      const result = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: now });
      const core = expected(STOPS, now);

      const jobs = await jobsOf(tx, org.orgId);
      for (const stop of core) {
        const row = jobs.find((candidate) => candidate.reference === stop.reference);
        expect(row?.status).toBe(stop.status);
        const outcome = stop.outcome;
        expect(row?.failureReason).toBe(
          stop.status === "failed" && outcome.type === "fail" ? outcome.reason : null,
        );
        expect(row?.podRecipientName).toBe(
          stop.status === "delivered" && outcome.type === "deliver" ? outcome.recipientName : null,
        );
      }

      const moves = (await eventsOf(tx, org.orgId)).filter(
        (event) => event.type !== "create" && event.type !== "assign",
      );
      const byReference = [...core].sort((a, b) => a.reference.localeCompare(b.reference));
      expect(moves).toEqual(
        byReference.flatMap((stop) =>
          stop.due.map((move) => ({
            reference: stop.reference,
            type: move.action.type,
            failureReason: move.action.type === "fail" ? move.action.reason : null,
            actor: "system" as const,
            actorUserId: null,
            occurredAt: move.at,
          })),
        ),
      );
      expect(result).toMatchObject({ skipped: false, simulatedAt: now });
      if (result.skipped) throw new Error("expected an advance");
      expect(result.changes.map((change) => change.status).sort()).toEqual(
        core
          .filter((stop) => stop.due.length > 0)
          .map((stop) => stop.status)
          .sort(),
      );
    });
  });

  test("by the end of the day every stop is delivered or failed, the failure with its reason", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("18:00:00") });

      const jobs = await jobsOf(tx, org.orgId);
      expect(jobs.every((row) => row.status === "delivered" || row.status === "failed")).toBe(true);
      const failed = jobs.find((row) => row.reference === FAILING);
      expect(failed?.status).toBe("failed");
      expect(failed?.failureReason).not.toBeNull();
      expect(failed?.podSignature).toBeNull();
    });
  });

  test("running it again for the same time changes nothing", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      const wallNow = at("09:10:00");
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow });
      const jobs = await jobsOf(tx, org.orgId);
      const events = await eventsOf(tx, org.orgId);

      const again = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow });
      expect(again).toEqual({ skipped: false, simulatedAt: wallNow, changes: [] });
      expect(await jobsOf(tx, org.orgId)).toEqual(jobs);
      expect(await eventsOf(tx, org.orgId)).toEqual(events);
    });
  });

  test("advancing in small steps ends the same as one catch-up, and leaves other orgs alone", async () => {
    await withRollback(async (tx) => {
      const ticking = await vanWith(tx);
      const catchingUp = await vanWith(tx);
      const idle = await vanWith(tx);

      // Anchored at 08:00 on the first tick, so simulated time is wall time.
      for (const time of ["08:00:00", "08:47:00", "09:31:00", "10:02:00", "13:00:00"]) {
        await advanceOrg(tx, ticking.org.orgId, { minIntervalMs: 0, wallNow: at(time) });
      }
      await advanceOrg(tx, catchingUp.org.orgId, { minIntervalMs: 0, wallNow: at("13:00:00") });

      expect(await jobsOf(tx, ticking.org.orgId)).toEqual(await jobsOf(tx, catchingUp.org.orgId));
      const withoutUser = (rows: Awaited<ReturnType<typeof eventsOf>>) =>
        rows.map(({ actorUserId, ...event }) => ({ ...event, byDispatcher: actorUserId !== null }));
      expect(withoutUser(await eventsOf(tx, ticking.org.orgId))).toEqual(
        withoutUser(await eventsOf(tx, catchingUp.org.orgId)),
      );

      const untouched = await jobsOf(tx, idle.org.orgId);
      expect(untouched.every((row) => row.status === "assigned")).toBe(true);
      expect(await eventsOf(tx, idle.org.orgId)).toHaveLength(STOPS.length * 2);
      expect(await clockOf(tx, idle.org.orgId)).toBeUndefined();
    });
  });

  test("skips an org advanced less than minIntervalMs ago", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      const first = at("08:00:00");
      await advanceOrg(tx, org.orgId, { minIntervalMs: 30_000, wallNow: first });
      const events = await eventsOf(tx, org.orgId);

      const soon = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 30_000,
        wallNow: at("08:00:29"),
      });
      expect(soon).toEqual({ skipped: true });
      expect(await eventsOf(tx, org.orgId)).toEqual(events);
      expect((await clockOf(tx, org.orgId))?.advancedAt).toEqual(first);

      const later = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 30_000,
        wallNow: at("08:00:30"),
      });
      expect(later.skipped).toBe(false);
    });
  });

  test("runs on the org's clock: at speed 10, six wall minutes are an hour", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("08:00:00") });
      await tx.update(simClock).set({ speed: 10 }).where(inOrg(simClock.orgId, org.orgId));

      const wallNow = at("08:06:00");
      expect(await orgNow(tx, org.orgId, wallNow)).toEqual(at("09:00:00"));
      const result = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow });
      expect(result).toMatchObject({ skipped: false, simulatedAt: at("09:00:00") });
      expect((await clockOf(tx, org.orgId))?.advancedTo).toEqual(at("09:00:00"));
      const statuses = (await jobsOf(tx, org.orgId)).map((row) => row.status);
      expect(statuses).toEqual(
        expected(STOPS, at("09:00:00"))
          .sort((a, b) => a.reference.localeCompare(b.reference))
          .map((stop) => stop.status),
      );
    });
  });

  test("a new speed re-anchors the clock at its simulated now, without a jump", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("08:00:00") });

      const fast = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 0,
        speed: 10,
        wallNow: at("08:01:00"),
      });
      expect(fast).toMatchObject({ skipped: false, simulatedAt: at("08:01:00") });
      expect(await clockOf(tx, org.orgId)).toMatchObject({
        anchorSimAt: at("08:01:00"),
        anchorWallAt: at("08:01:00"),
        speed: 10,
      });
      expect(await orgNow(tx, org.orgId, at("08:02:00"))).toEqual(at("08:11:00"));

      // Slowing down goes on from where the fast clock got to, never back.
      const slow = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 0,
        speed: 1,
        wallNow: at("08:02:00"),
      });
      expect(slow).toMatchObject({ skipped: false, simulatedAt: at("08:11:00") });
      expect(await orgNow(tx, org.orgId, at("08:03:00"))).toEqual(at("08:12:00"));
    });
  });

  test("the same speed leaves the clock's anchor alone", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("08:00:00") });
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, speed: 1, wallNow: at("08:05:00") });
      expect(await clockOf(tx, org.orgId)).toMatchObject({
        anchorSimAt: at("08:00:00"),
        anchorWallAt: at("08:00:00"),
        speed: 1,
        advancedTo: at("08:05:00"),
      });
    });
  });

  test("a skipped advance still takes the new speed", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("08:00:00") });
      const result = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 30_000,
        speed: 5,
        wallNow: at("08:00:10"),
      });
      expect(result).toEqual({ skipped: true });
      expect((await clockOf(tx, org.orgId))?.speed).toBe(5);
    });
  });

  test("an org with no clock runs on the wall clock", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      expect(await orgNow(tx, org.orgId, at("11:00:00"))).toEqual(at("11:00:00"));
    });
  });

  test("leaves a van alone before its shift starts, and jobs not on a van", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx);
      const waiting = await createJob(tx, { orgId: org.orgId });
      const result = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 0,
        wallNow: at("06:59:00"),
      });

      expect(result).toMatchObject({ skipped: false, changes: [] });
      const jobs = await jobsOf(tx, org.orgId);
      expect(jobs.find((row) => row.reference === waiting.reference)?.status).toBe("created");
      expect(jobs.filter((row) => row.status === "assigned")).toHaveLength(STOPS.length);
    });
  });

  test("picks up a job assigned mid-shift when it was assigned", async () => {
    await withRollback(async (tx) => {
      const late = {
        reference: "T-LATE",
        scheduledAt: at("10:45:00"),
        assignedAt: at("09:40:00"),
      };
      const stops = [...STOPS, late];
      const { org } = await vanWith(tx, stops);
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("18:00:00") });

      const pickUp = (await eventsOf(tx, org.orgId)).find(
        (event) => event.reference === "T-LATE" && event.type === "pick_up",
      );
      expect(pickUp?.occurredAt).toEqual(late.assignedAt);
    });
  });

  test("refuses a job on a van with no assign event", async () => {
    await withRollback(async (tx) => {
      const { org, driverId } = await vanWith(tx, []);
      await createJob(tx, { orgId: org.orgId, ...onVan(driverId), reference: "T-ORPHAN" });

      let error: unknown;
      await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("12:00:00") }).catch(
        (caught: unknown) => {
          error = caught;
        },
      );
      expect(String(error)).toContain("T-ORPHAN");
    });
  });
});

describe("clockedOrgs", () => {
  test("lists every org with a clock, and no org without one", async () => {
    await withRollback(async (tx) => {
      const { org: clocked } = await vanWith(tx, []);
      await advanceOrg(tx, clocked.orgId, { minIntervalMs: 0 });
      const unclocked = await createOrg(tx);

      const orgs = await clockedOrgs(tx);
      expect(orgs).toContain(clocked.orgId);
      expect(orgs).not.toContain(unclocked.orgId);
    });
  });
});

describe("advanceOrg on a seeded org", () => {
  test("finishes a reopened past day exactly as the seed wrote it", async () => {
    // The seed drives past days through the same core as the catch-up, so a
    // past day left open and then advanced ends with the seed's history.
    const yesterday = "2026-12-01";
    const plan = planSeed({ now: at("06:00:00"), routes: await loadRoutes(), historyDays: 1 });
    const reopened = {
      ...plan,
      jobs: plan.jobs.map((planned) =>
        planned.day === yesterday && planned.van !== null
          ? {
              ...planned,
              status: "assigned" as const,
              failureReason: null,
              podRecipientName: null,
              podSignature: null,
              events: planned.events.slice(0, 2),
            }
          : planned,
      ),
    };
    const seeded = plan.jobs.filter((planned) => planned.day === yesterday);
    const byReference = (a: { reference: string }, b: { reference: string }) =>
      a.reference.localeCompare(b.reference);

    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await seedOrg(tx, org.orgId, reopened, org.userId);
      const result = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("06:00:00") });
      expect(result.skipped).toBe(false);

      const jobs = await tx
        .select({
          reference: job.reference,
          status: job.status,
          failureReason: job.failureReason,
          podRecipientName: job.podRecipientName,
          podSignature: job.podSignature,
        })
        .from(job)
        .where(inOrg(job.orgId, org.orgId, eq(job.day, yesterday)));
      expect(jobs.toSorted(byReference)).toEqual(
        seeded
          .map(({ reference, status, failureReason, podRecipientName, podSignature }) => ({
            reference,
            status,
            failureReason,
            podRecipientName,
            podSignature,
          }))
          .toSorted(byReference),
      );

      const events = await tx
        .select({
          reference: job.reference,
          type: jobEvent.type,
          failureReason: jobEvent.failureReason,
          actor: jobEvent.actor,
          occurredAt: jobEvent.occurredAt,
        })
        .from(jobEvent)
        .innerJoin(job, eq(job.id, jobEvent.jobId))
        .where(inOrg(jobEvent.orgId, org.orgId, eq(job.day, yesterday)));
      const inOrder = <T extends { reference: string; occurredAt: Date }>(rows: T[]) =>
        rows.toSorted(
          (a, b) => byReference(a, b) || a.occurredAt.getTime() - b.occurredAt.getTime(),
        );
      expect(inOrder(events)).toEqual(
        inOrder(
          seeded.flatMap((planned) =>
            planned.events.map((event) => ({ reference: planned.reference, ...event })),
          ),
        ),
      );
    });
  });

  test("moves today's vans on without a refused move, and leaves past days as they were", async () => {
    const routes = await loadRoutes();
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const plan = planSeed({ now: at("06:00:00"), routes, historyDays: 1 });
      await seedOrg(tx, org.orgId, plan, org.userId);
      const past = () =>
        tx
          .select({ count: count() })
          .from(jobEvent)
          .innerJoin(job, eq(job.id, jobEvent.jobId))
          .where(inOrg(jobEvent.orgId, org.orgId, lt(job.day, DAY)));
      const before = await past();

      const noon = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("12:00:00") });
      if (noon.skipped) throw new Error("expected an advance");
      expect(noon.changes.length).toBeGreaterThan(0);
      expect(await past()).toEqual(before);

      const again = await advanceOrg(tx, org.orgId, { minIntervalMs: 0, wallNow: at("12:00:00") });
      expect(again).toMatchObject({ changes: [] });

      const late = await advanceOrg(tx, org.orgId, {
        minIntervalMs: 0,
        wallNow: new Date("2026-12-03T06:00:00Z"),
      });
      expect(late.skipped).toBe(false);
      const open = await tx
        .select({ count: count() })
        .from(job)
        .where(
          inOrg(
            job.orgId,
            org.orgId,
            eq(job.day, DAY),
            inArray(job.status, ["assigned", "picked_up", "in_transit"]),
          ),
        );
      expect(open).toEqual([{ count: 0 }]);
    });
  });
});

describe("applyChanges", () => {
  test("writes nothing for a job no longer in the status it was read in", async () => {
    await withRollback(async (tx) => {
      const { org } = await vanWith(tx, STOPS.slice(0, 1));
      const [row] = await tx.select().from(job).where(inOrg(job.orgId, org.orgId));
      if (row === undefined) throw new Error("no job");

      const applied = await applyChanges(tx, org.orgId, [
        {
          jobId: row.id,
          fromStatus: "picked_up",
          toStatus: "in_transit",
          failureReason: null,
          podRecipientName: null,
          podSignature: null,
          moves: [{ action: { type: "start_delivery" }, at: at("08:00:00") }],
        },
      ]);

      expect(applied).toEqual([]);
      expect((await jobsOf(tx, org.orgId))[0]?.status).toBe("assigned");
      expect(await eventsOf(tx, org.orgId)).toHaveLength(2);
    });
  });

  test("never writes to another org's job", async () => {
    await withRollback(async (tx) => {
      const mine = await vanWith(tx, []);
      const theirs = await vanWith(tx, STOPS.slice(0, 1));
      const [row] = await tx.select().from(job).where(inOrg(job.orgId, theirs.org.orgId));
      if (row === undefined) throw new Error("no job");

      const applied = await applyChanges(tx, mine.org.orgId, [
        {
          jobId: row.id,
          fromStatus: "assigned",
          toStatus: "picked_up",
          failureReason: null,
          podRecipientName: null,
          podSignature: null,
          moves: [{ action: { type: "pick_up" }, at: at("07:00:00") }],
        },
      ]);

      expect(applied).toEqual([]);
      expect((await jobsOf(tx, theirs.org.orgId))[0]?.status).toBe("assigned");
    });
  });
});

describe("advanceOrg, two at once", () => {
  test("only one of two simultaneous advances does the work", async () => {
    const { db } = testDb;
    const { org } = await vanWith(db);
    try {
      const wallNow = at("12:00:00");
      const results = await Promise.all([
        advanceOrg(db, org.orgId, { minIntervalMs: 30_000, wallNow }),
        advanceOrg(db, org.orgId, { minIntervalMs: 30_000, wallNow }),
      ]);

      expect(results.filter((result) => result.skipped)).toHaveLength(1);
      const due = expected(STOPS, wallNow).flatMap((stop) => stop.due);
      expect(await eventsOf(db, org.orgId)).toHaveLength(STOPS.length * 2 + due.length);
    } finally {
      await db.delete(organization).where(eq(organization.id, org.orgId));
      await db.delete(user).where(eq(user.id, org.userId));
    }
  });
});
