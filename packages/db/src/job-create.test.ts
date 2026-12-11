import { describe, expect, test } from "bun:test";
import { pointFor } from "@relay/sim/fake";
import { eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import { actOnJob } from "./job-actions.ts";
import { createJob, type CreateRefusal, type CreateResult, type NewJob } from "./job-create.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { idempotencyKey, job, jobEvent, organization, simClock, user } from "./schema/index.ts";
import {
  createJob as insertJob,
  createOrg,
  createShift,
  DAY,
  type TestOrg,
  testDb,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const MINUTE = 60_000;
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00Z`);
const NOW = at("12:00");
const TOMORROW = "2026-12-03";
const newKey = () => crypto.randomUUID();
const after = (start: Date, minutes: number) => new Date(start.getTime() + minutes * MINUTE);

const order: NewJob = {
  service: "same_day",
  windowStartsAt: at("14:00"),
  customerName: "Test Customer",
  address: "2 Test Road, Leeds",
  postcode: "LS6 2AB",
};

const create = (
  db: Database,
  org: TestOrg,
  fields: Partial<NewJob> = {},
  { key = newKey(), now = NOW }: { key?: string; now?: Date } = {},
) => createJob(db, org.orgId, { job: { ...order, ...fields }, userId: org.userId, key }, now);

function done(result: CreateResult) {
  if (!result.ok) throw new Error(`expected the job to be created, got ${result.code}`);
  return result.job;
}

const refused = (reason: CreateRefusal): CreateResult => ({ ok: false, code: "refused", reason });

const rowsOf = (db: Database, orgId: OrgId) => db.select().from(job).where(inOrg(job.orgId, orgId));
const eventsOf = (db: Database, orgId: OrgId) =>
  db.select().from(jobEvent).where(inOrg(jobEvent.orgId, orgId));

describe("createJob", () => {
  test("writes an unassigned job and its create event by the dispatcher", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx, { name: "Alpha" });
      const created = done(await create(tx, org));
      expect(created).toEqual({
        id: created.id,
        reference: "NL-20261202-0001",
        customerName: "Test Customer",
        address: "2 Test Road, Leeds",
        postcode: "LS6 2AB",
        service: "same_day",
        day: DAY,
        windowStartsAt: at("14:00"),
        windowEndsAt: at("16:00"),
        status: "created",
        failureReason: null,
        scheduledStopAt: null,
        driver: null,
        proofOfDelivery: null,
        events: [
          {
            type: "create",
            occurredAt: NOW,
            actor: "dispatcher",
            dispatcherName: "Alpha Dispatcher",
            failureReason: null,
          },
        ],
      });
      expect(await rowsOf(tx, org.orgId)).toMatchObject([{ location: pointFor("LS6 2AB") }]);
      expect(await eventsOf(tx, org.orgId)).toMatchObject([
        { jobId: created.id, actorUserId: org.userId },
      ]);
    });
  });

  test("a standard window lasts four hours", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const created = done(await create(tx, org, { service: "standard" }));
      expect(created.windowEndsAt).toEqual(at("18:00"));
    });
  });

  test("the event is at the org's simulated time, which the window is checked against", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      // A day ahead of the wall clock.
      await tx.insert(simClock).values({
        orgId: org.orgId,
        anchorSimAt: at("12:00", TOMORROW),
        anchorWallAt: NOW,
      });
      expect(await create(tx, org)).toEqual(refused("window_passed"));
      const created = done(await create(tx, org, { windowStartsAt: at("14:00", TOMORROW) }));
      expect(created.events.map((event) => event.occurredAt)).toEqual([at("12:00", TOMORROW)]);
    });
  });

  test("a job created can be assigned", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const { driverId } = await createShift(tx, { orgId: org.orgId });
      const created = done(await create(tx, org));
      const result = await actOnJob(
        tx,
        org.orgId,
        {
          jobId: created.id,
          action: { type: "assign", driverId },
          userId: org.userId,
          key: newKey(),
        },
        NOW,
      );
      if (!result.ok) throw new Error(result.code);
      expect(result.job.events.map((event) => event.type)).toEqual(["create", "assign"]);
    });
  });
});

describe("the window", () => {
  test.each([
    ["already started, 15 minutes ago", after(NOW, -15)],
    ["starting now", NOW],
    ["the last of tomorrow", at("23:59", TOMORROW)],
  ])("may be %s", async (_, windowStartsAt) => {
    await withRollback(async (tx) => {
      done(await create(tx, await createOrg(tx), { windowStartsAt }));
    });
  });

  test.each<[what: string, windowStartsAt: Date, reason: CreateRefusal]>([
    ["started over 15 minutes ago", after(NOW, -16), "window_passed"],
    ["starts the day after tomorrow", at("00:00", "2026-12-04"), "too_far_ahead"],
    ["starts in the year 9999", new Date("9999-12-31T23:59:59Z"), "too_far_ahead"],
    ["started in the year 1", new Date("0001-01-01T00:00:00Z"), "window_passed"],
  ])("is refused, changing nothing, when it %s", async (_, windowStartsAt, reason) => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      expect(await create(tx, org, { windowStartsAt }, { key })).toEqual(refused(reason));
      expect(await rowsOf(tx, org.orgId)).toEqual([]);
      expect(await eventsOf(tx, org.orgId)).toEqual([]);
      // The key is still free.
      done(await create(tx, org, {}, { key }));
    });
  });

  test("is refused when it started minutes ago but yesterday", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const now = at("00:05");
      expect(await create(tx, org, { windowStartsAt: after(now, -10) }, { now })).toEqual(
        refused("window_passed"),
      );
    });
  });

  test("its day is the date in Leeds, also in summer time", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      // 23:30 UTC on 1 July is 00:30 on 2 July in Leeds.
      const created = done(
        await create(
          tx,
          org,
          { windowStartsAt: at("23:30", "2026-07-01") },
          { now: at("22:00", "2026-07-01") },
        ),
      );
      expect(created).toMatchObject({ day: "2026-07-02", reference: "NL-20260702-0001" });
    });
  });
});

describe("the reference", () => {
  test("is one more than the day's highest in the organisation", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const { orgId } = org;
      // Out of order, and beside references of no set form.
      for (const reference of ["NL-20261202-0041", "NL-20261202-0007", "NL-a1b2c3d4"]) {
        await insertJob(tx, { orgId, reference });
      }
      await insertJob(tx, { orgId: (await createOrg(tx)).orgId, reference: "NL-20261202-0900" });

      const references = [
        done(await create(tx, org)),
        done(await create(tx, org)),
        done(await create(tx, org, { windowStartsAt: at("09:00", TOMORROW) })),
      ].map((created) => created.reference);
      expect(references).toEqual(["NL-20261202-0042", "NL-20261202-0043", "NL-20261203-0001"]);
    });
  });

  test("the day is full after 9999", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await insertJob(tx, { orgId: org.orgId, reference: "NL-20261202-9998" });
      expect(done(await create(tx, org)).reference).toBe("NL-20261202-9999");
      expect(await create(tx, org)).toEqual(refused("day_full"));
      expect(await rowsOf(tx, org.orgId)).toHaveLength(2);
    });
  });
});

describe("the idempotency key", () => {
  test("a repeat answers with the job as it now is, even once its window has passed", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      const first = done(await create(tx, org, {}, { key }));
      expect(done(await create(tx, org, {}, { key }))).toEqual(first);

      await actOnJob(
        tx,
        org.orgId,
        { jobId: first.id, action: { type: "cancel" }, userId: org.userId, key: newKey() },
        NOW,
      );
      const late = done(await create(tx, org, {}, { key, now: at("20:00") }));
      expect(late).toMatchObject({ id: first.id, status: "cancelled" });
      expect(await rowsOf(tx, org.orgId)).toHaveLength(1);
    });
  });

  test("is refused for an order that differs in any way", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      done(await create(tx, org, {}, { key }));
      const changes: Partial<NewJob>[] = [
        { service: "standard" },
        { windowStartsAt: at("14:01") },
        { customerName: "Another Customer" },
        { address: "3 Test Road, Leeds" },
        { postcode: "LS6 2AD" },
      ];
      for (const change of changes) {
        expect(await create(tx, org, change, { key })).toEqual({ ok: false, code: "key_reused" });
      }
      expect(await rowsOf(tx, org.orgId)).toHaveLength(1);
    });
  });

  test("cannot be shared with an action on a job, either way round", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const [forCreate, forCancel] = [newKey(), newKey()];
      const { id: jobId } = done(await create(tx, org, {}, { key: forCreate }));
      const cancel = (key: string) =>
        actOnJob(
          tx,
          org.orgId,
          { jobId, action: { type: "cancel" }, userId: org.userId, key },
          NOW,
        );
      expect(await cancel(forCreate)).toEqual({ ok: false, code: "key_reused" });
      expect((await cancel(forCancel)).ok).toBe(true);
      expect(await create(tx, org, {}, { key: forCancel })).toEqual({
        ok: false,
        code: "key_reused",
      });
    });
  });

  test("belongs to its organisation: another can use the same one for its own job", async () => {
    await withRollback(async (tx) => {
      const [mine, theirs] = [await createOrg(tx), await createOrg(tx)];
      const key = newKey();
      const jobs = [
        done(await create(tx, mine, {}, { key })),
        done(await create(tx, theirs, {}, { key })),
      ];
      expect(jobs[0]?.id).not.toBe(jobs[1]?.id);
      expect(jobs.map((row) => row.reference)).toEqual(["NL-20261202-0001", "NL-20261202-0001"]);
      expect(await rowsOf(tx, mine.orgId)).toHaveLength(1);
      expect(await rowsOf(tx, theirs.orgId)).toHaveLength(1);
    });
  });

  test("goes with its job, so after a reseed the same request makes a new one", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      const first = done(await create(tx, org, {}, { key }));
      // As a reseed does.
      await tx.delete(job).where(inOrg(job.orgId, org.orgId));
      expect(
        await tx.select().from(idempotencyKey).where(inOrg(idempotencyKey.orgId, org.orgId)),
      ).toEqual([]);
      expect(done(await create(tx, org, {}, { key })).id).not.toBe(first.id);
    });
  });
});

describe("two at once", () => {
  // Real connections, so the two transactions contend for the clock row.
  async function committed(run: (org: TestOrg) => Promise<void>) {
    const org = await createOrg(testDb.db);
    try {
      await run(org);
    } finally {
      await testDb.db.delete(organization).where(eq(organization.id, org.orgId));
      await testDb.db.delete(user).where(eq(user.id, org.userId));
    }
  }

  test("the same request sent twice makes one job, and both get it", async () => {
    await committed(async (org) => {
      const key = newKey();
      const jobs = await Promise.all([1, 2].map(() => create(testDb.db, org, {}, { key })));
      const ids = jobs.map((result) => done(result).id);
      expect(new Set(ids).size).toBe(1);
      expect(await rowsOf(testDb.db, org.orgId)).toHaveLength(1);
      expect(await eventsOf(testDb.db, org.orgId)).toHaveLength(1);
    });
  });

  test("orders at the same moment get references of their own", async () => {
    await committed(async (org) => {
      const jobs = await Promise.all(Array.from({ length: 5 }, () => create(testDb.db, org)));
      const references = jobs.map((result) => done(result).reference).sort();
      expect(references).toEqual([1, 2, 3, 4, 5].map((n) => `NL-20261202-000${String(n)}`));
    });
  });
});
