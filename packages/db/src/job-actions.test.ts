import { describe, expect, test } from "bun:test";
import { DEFAULT_GAP_MINUTES } from "@relay/sim/schedule";
import { LOADING_MINUTES } from "@relay/sim/van-day";
import { asc, eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import {
  type ActionRequest,
  actOnJob,
  type ActionResult,
  type DispatcherAction,
} from "./job-actions.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { idempotencyKey, job, jobEvent, organization, simClock, user } from "./schema/index.ts";
import {
  createDriver,
  createJob,
  createJobEvent,
  createOrg,
  createShift,
  DAY,
  ENDS_AT,
  onVan,
  STARTS_AT,
  type TestOrg,
  testDb,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);
// Before the van's shift, which runs from 07:00 to 17:00.
const EARLY = at("06:00");
const MINUTE = 60_000;
const newKey = () => crypto.randomUUID();

// An org with one van on shift on DAY and one job waiting.
async function scene(db: Database) {
  const org = await createOrg(db, { name: "Alpha" });
  const { driverId } = await createShift(db, { orgId: org.orgId });
  const waiting = await createJob(db, { orgId: org.orgId });
  return { org, driverId, jobId: waiting.id };
}

const act = (
  db: Database,
  org: TestOrg,
  jobId: string,
  action: DispatcherAction,
  { key = newKey(), now = EARLY }: { key?: string; now?: Date } = {},
) => {
  const request: ActionRequest = { jobId, action, userId: org.userId, key };
  return actOnJob(db, org.orgId, request, now);
};

const assign = (driverId: string): DispatcherAction => ({ type: "assign", driverId });

function done(result: ActionResult) {
  if (!result.ok) throw new Error(`expected the action to be taken, got ${result.code}`);
  return result.job;
}

async function rowOf(db: Database, orgId: OrgId, jobId: string) {
  const [row] = await db
    .select({
      status: job.status,
      driverId: job.driverId,
      scheduledStopAt: job.scheduledStopAt,
    })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.id, jobId)));
  return row;
}

async function eventsOf(db: Database, orgId: OrgId, jobId: string) {
  return db
    .select({
      type: jobEvent.type,
      actor: jobEvent.actor,
      actorUserId: jobEvent.actorUserId,
      occurredAt: jobEvent.occurredAt,
    })
    .from(jobEvent)
    .where(inOrg(jobEvent.orgId, orgId, eq(jobEvent.jobId, jobId)))
    .orderBy(asc(jobEvent.occurredAt));
}

const keysOf = (db: Database, orgId: OrgId) =>
  db.select().from(idempotencyKey).where(inOrg(idempotencyKey.orgId, orgId));

// A job on the van, assigned the evening before.
async function onTheVan(db: Database, org: TestOrg, driverId: string, stopAt: Date) {
  const row = await createJob(db, {
    orgId: org.orgId,
    ...onVan(driverId),
    scheduledStopAt: stopAt,
  });
  await createJobEvent(db, {
    orgId: org.orgId,
    jobId: row.id,
    type: "assign",
    actor: "dispatcher",
    actorUserId: org.userId,
    occurredAt: new Date(STARTS_AT.getTime() - 12 * 60 * MINUTE),
  });
  return row;
}

describe("assign", () => {
  test("puts the job on the van, with an event by the dispatcher at that time", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const assigned = done(await act(tx, org, jobId, assign(driverId)));

      const stopAt = new Date(
        STARTS_AT.getTime() + (LOADING_MINUTES + DEFAULT_GAP_MINUTES) * MINUTE,
      );
      expect(assigned).toMatchObject({
        id: jobId,
        status: "assigned",
        driver: { id: driverId, name: "Test Driver" },
        scheduledStopAt: stopAt,
      });
      expect(assigned.events).toEqual([
        {
          type: "assign",
          occurredAt: EARLY,
          actor: "dispatcher",
          dispatcherName: "Alpha Dispatcher",
          failureReason: null,
        },
      ]);
      expect(await rowOf(tx, org.orgId, jobId)).toEqual({
        status: "assigned",
        driverId,
        scheduledStopAt: stopAt,
      });
      expect(await eventsOf(tx, org.orgId, jobId)).toEqual([
        { type: "assign", actor: "dispatcher", actorUserId: org.userId, occurredAt: EARLY },
      ]);
    });
  });

  test("goes an average gap after the van's last stop, and the next after that", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const second = await createJob(tx, { orgId: org.orgId });
      for (const time of ["09:00", "09:20", "09:50"]) {
        await onTheVan(tx, org, driverId, at(time));
      }
      const first = done(await act(tx, org, jobId, assign(driverId)));
      expect(first.scheduledStopAt).toEqual(at("10:15"));
      const next = done(await act(tx, org, second.id, assign(driverId)));
      expect(next.scheduledStopAt).toEqual(at("10:40"));
    });
  });

  test("counts only that driver's stops, that day", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const other = await createShift(tx, { orgId: org.orgId });
      await onTheVan(tx, org, other.driverId, at("15:00"));
      const tomorrow = new Date(at("15:00").getTime() + 24 * 60 * MINUTE);
      const shiftOf = (time: Date) => new Date(time.getTime() + 24 * 60 * MINUTE);
      await createShift(tx, {
        orgId: org.orgId,
        driverId,
        day: "2026-12-03",
        startsAt: shiftOf(STARTS_AT),
        endsAt: shiftOf(ENDS_AT),
      });
      await createJob(tx, {
        orgId: org.orgId,
        ...onVan(driverId),
        day: "2026-12-03",
        windowStartsAt: shiftOf(at("13:00")),
        windowEndsAt: shiftOf(at("16:00")),
        scheduledStopAt: tomorrow,
      });

      const assigned = done(await act(tx, org, jobId, assign(driverId)));
      expect(assigned.scheduledStopAt).toEqual(at("08:05"));
    });
  });

  test("runs on the org's clock, not the wall clock", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      // Six wall minutes at speed 10 are an hour.
      await tx.insert(simClock).values({
        orgId: org.orgId,
        anchorSimAt: at("09:00"),
        anchorWallAt: at("03:00"),
        speed: 10,
      });
      const assigned = done(await act(tx, org, jobId, assign(driverId), { now: at("03:06") }));
      expect(assigned.events[0]?.occurredAt).toEqual(at("10:00"));
      expect(assigned.scheduledStopAt).toEqual(at("10:20"));
    });
  });

  test("a job can be assigned again after it was unassigned", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const other = await createShift(tx, { orgId: org.orgId });
      done(await act(tx, org, jobId, assign(driverId), { now: at("05:00") }));
      done(await act(tx, org, jobId, { type: "unassign" }, { now: at("05:10") }));
      const again = done(await act(tx, org, jobId, assign(other.driverId), { now: at("05:20") }));
      expect(again.driver?.id).toBe(other.driverId);
      expect(again.events.map((event) => event.type)).toEqual(["assign", "unassign", "assign"]);
    });
  });

  test("is refused, changing nothing, when the driver has no shift on the job's day", async () => {
    await withRollback(async (tx) => {
      const { org, jobId } = await scene(tx);
      const resting = await createDriver(tx, { orgId: org.orgId });
      expect(await act(tx, org, jobId, assign(resting.id))).toEqual({
        ok: false,
        code: "refused",
        reason: "driver_not_on_shift",
        jobStatus: "created",
      });
      expect((await rowOf(tx, org.orgId, jobId))?.status).toBe("created");
      expect(await eventsOf(tx, org.orgId, jobId)).toEqual([]);
      expect(await keysOf(tx, org.orgId)).toEqual([]);
    });
  });

  test("is refused when the van has no time left, or its shift is over", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const refused = {
        ok: false as const,
        code: "refused" as const,
        reason: "no_time_left" as const,
        jobStatus: "created" as const,
      };
      // Last call is 16:30, with a gap of 20 minutes.
      const late = await act(tx, org, jobId, assign(driverId), { now: at("16:11") });
      expect(late).toEqual(refused);
      const over = await act(tx, org, jobId, assign(driverId), { now: at("18:00") });
      expect(over).toEqual(refused);
      const inTime = await act(tx, org, jobId, assign(driverId), { now: at("16:10") });
      expect(done(inTime).scheduledStopAt).toEqual(at("16:30"));
    });
  });

  test("a driver or job of another organisation, or of none, is not found", async () => {
    await withRollback(async (tx) => {
      const mine = await scene(tx);
      const theirs = await scene(tx);
      for (const [jobId, driverId] of [
        [mine.jobId, theirs.driverId],
        [mine.jobId, UNKNOWN_ID],
        [theirs.jobId, mine.driverId],
        [UNKNOWN_ID, mine.driverId],
      ] as const) {
        expect(await act(tx, mine.org, jobId, assign(driverId))).toEqual({
          ok: false,
          code: "not_found",
        });
      }
      for (const { org, jobId } of [mine, theirs]) {
        expect((await rowOf(tx, org.orgId, jobId))?.status).toBe("created");
        expect(await eventsOf(tx, org.orgId, jobId)).toEqual([]);
      }
    });
  });
});

describe("unassign and cancel", () => {
  test("unassigning puts the job back to waiting, off the van", async () => {
    await withRollback(async (tx) => {
      const { org, driverId } = await scene(tx);
      const row = await onTheVan(tx, org, driverId, at("09:00"));
      const waiting = done(await act(tx, org, row.id, { type: "unassign" }));
      expect(waiting).toMatchObject({ status: "created", driver: null, scheduledStopAt: null });
      expect(waiting.events.map((event) => event.type)).toEqual(["assign", "unassign"]);
    });
  });

  test("cancels a waiting job, and an assigned one, which comes off the van", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const row = await onTheVan(tx, org, driverId, at("09:00"));
      for (const id of [jobId, row.id]) {
        const cancelled = done(await act(tx, org, id, { type: "cancel" }));
        expect(cancelled).toMatchObject({
          status: "cancelled",
          driver: null,
          scheduledStopAt: null,
        });
        expect(cancelled.events.at(-1)?.type).toBe("cancel");
      }
    });
  });

  test("every action the status does not allow is refused, naming the status", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const row = await onTheVan(tx, org, driverId, at("09:00"));
      done(await act(tx, org, jobId, { type: "cancel" }));
      const waiting = await createJob(tx, { orgId: org.orgId });
      const cases = [
        [waiting.id, { type: "unassign" }, "created"],
        [row.id, assign(driverId), "assigned"],
        [jobId, assign(driverId), "cancelled"],
        [jobId, { type: "unassign" }, "cancelled"],
        [jobId, { type: "cancel" }, "cancelled"],
      ] as const;
      for (const [id, action, jobStatus] of cases) {
        expect(await act(tx, org, id, action)).toEqual({
          ok: false,
          code: "refused",
          reason: "invalid_from_status",
          jobStatus,
        });
      }
    });
  });

  test("a job its van has picked up cannot be taken off, though not yet recorded", async () => {
    await withRollback(async (tx) => {
      const { org, driverId } = await scene(tx);
      // Assigned in the database, but the shift began at 07:00.
      const row = await onTheVan(tx, org, driverId, at("09:00"));
      for (const type of ["unassign", "cancel"] as const) {
        expect(await act(tx, org, row.id, { type }, { now: at("07:01") })).toEqual({
          ok: false,
          code: "refused",
          reason: "invalid_from_status",
          jobStatus: "picked_up",
        });
      }
      // The simulation's move stands, written once.
      expect((await rowOf(tx, org.orgId, row.id))?.status).toBe("picked_up");
      expect((await eventsOf(tx, org.orgId, row.id)).map((event) => event.type)).toEqual([
        "assign",
        "pick_up",
      ]);
    });
  });
});

describe("the idempotency key", () => {
  test("a repeat answers with the job as it now is, and changes nothing", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const key = newKey();
      const first = done(await act(tx, org, jobId, assign(driverId), { key }));
      const again = done(await act(tx, org, jobId, assign(driverId), { key }));
      expect(again).toEqual(first);
      expect(await eventsOf(tx, org.orgId, jobId)).toHaveLength(1);

      done(await act(tx, org, jobId, { type: "unassign" }));
      const late = done(await act(tx, org, jobId, assign(driverId), { key }));
      expect(late.status).toBe("created");
      expect(await eventsOf(tx, org.orgId, jobId)).toHaveLength(2);
    });
  });

  test("is refused for a different job, action or driver", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const otherJob = await createJob(tx, { orgId: org.orgId });
      const otherVan = await createShift(tx, { orgId: org.orgId });
      const key = newKey();
      done(await act(tx, org, jobId, assign(driverId), { key }));
      for (const [id, action] of [
        [otherJob.id, assign(driverId)],
        [jobId, { type: "unassign" }],
        [jobId, assign(otherVan.driverId)],
      ] as const) {
        expect(await act(tx, org, id, action, { key })).toEqual({ ok: false, code: "key_reused" });
      }
      expect((await rowOf(tx, org.orgId, jobId))?.driverId).toBe(driverId);
    });
  });

  test("is not used up by a refusal", async () => {
    await withRollback(async (tx) => {
      const { org, driverId, jobId } = await scene(tx);
      const key = newKey();
      const early = await act(tx, org, jobId, { type: "unassign" }, { key });
      expect(early.ok).toBe(false);
      done(await act(tx, org, jobId, assign(driverId)));
      done(await act(tx, org, jobId, { type: "unassign" }, { key }));
    });
  });

  test("belongs to its organisation: another can use the same one", async () => {
    await withRollback(async (tx) => {
      const mine = await scene(tx);
      const theirs = await scene(tx);
      const key = newKey();
      done(await act(tx, mine.org, mine.jobId, { type: "cancel" }, { key }));
      done(await act(tx, theirs.org, theirs.jobId, { type: "cancel" }, { key }));
    });
  });

  test("is forgotten after a day, in its own organisation only", async () => {
    await withRollback(async (tx) => {
      const mine = await scene(tx);
      const theirs = await scene(tx);
      const second = await createJob(tx, { orgId: mine.org.orgId });
      for (const { org, jobId } of [mine, theirs]) {
        done(await act(tx, org, jobId, { type: "cancel" }));
      }
      const now = new Date(EARLY.getTime() + 24 * 60 * MINUTE + 1);
      done(await act(tx, mine.org, second.id, { type: "cancel" }, { now }));
      expect((await keysOf(tx, mine.org.orgId)).map((row) => row.createdAt)).toEqual([now]);
      expect(await keysOf(tx, theirs.org.orgId)).toHaveLength(1);
    });
  });
});

describe("two at once", () => {
  // Real connections, so the two transactions contend for the clock row.
  async function committed(run: (scene: Awaited<ReturnType<typeof setUp>>) => Promise<void>) {
    const made = await setUp();
    try {
      await run(made);
    } finally {
      await testDb.db.delete(organization).where(eq(organization.id, made.org.orgId));
      await testDb.db.delete(user).where(eq(user.id, made.org.userId));
    }
  }
  const setUp = () => scene(testDb.db);

  test("the same request sent twice is taken once, and both get the job", async () => {
    await committed(async ({ org, driverId, jobId }) => {
      const key = newKey();
      const results = await Promise.all([
        act(testDb.db, org, jobId, assign(driverId), { key }),
        act(testDb.db, org, jobId, assign(driverId), { key }),
      ]);
      expect(results.map((result) => done(result).status)).toEqual(["assigned", "assigned"]);
      expect(await eventsOf(testDb.db, org.orgId, jobId)).toHaveLength(1);
    });
  });

  test("of two dispatchers assigning one job, the second is refused", async () => {
    await committed(async ({ org, driverId, jobId }) => {
      const results = await Promise.all([
        act(testDb.db, org, jobId, assign(driverId)),
        act(testDb.db, org, jobId, assign(driverId)),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toMatchObject({
        reason: "invalid_from_status",
        jobStatus: "assigned",
      });
      expect(await eventsOf(testDb.db, org.orgId, jobId)).toHaveLength(1);
    });
  });

  test("two jobs assigned to one van get different stop times", async () => {
    await committed(async ({ org, driverId, jobId }) => {
      const second = await createJob(testDb.db, { orgId: org.orgId });
      const jobs = await Promise.all(
        [jobId, second.id].map(async (id) => done(await act(testDb.db, org, id, assign(driverId)))),
      );
      const times = jobs.map((row) => row.scheduledStopAt?.getTime());
      expect(new Set(times).size).toBe(2);
    });
  });
});
