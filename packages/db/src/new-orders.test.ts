import { describe, expect, test } from "bun:test";
import { SAME_DAY_WINDOW_MINUTES } from "@relay/shared/jobs";
import { parsePostcode, pointFor } from "@relay/sim/fake";
import { eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import { actOnJob } from "./job-actions.ts";
import { createJob } from "./job-create.ts";
import {
  BATCH_SIZE,
  bringInOrders,
  MAX_WAITING,
  type OrdersRefusal,
  type OrdersResult,
} from "./new-orders.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import {
  idempotencyKey,
  idempotencyKeyJob,
  job,
  jobEvent,
  organization,
  simClock,
  user,
} from "./schema/index.ts";
import {
  createJob as insertJob,
  createOrg,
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

const press = (
  db: Database,
  org: TestOrg,
  { key = newKey(), now = NOW }: { key?: string; now?: Date } = {},
) => bringInOrders(db, org.orgId, { userId: org.userId, key }, now);

function done(result: OrdersResult) {
  if (!result.ok) throw new Error(`expected orders, got ${result.code}`);
  return result.jobs;
}

const refused = (reason: OrdersRefusal): OrdersResult => ({ ok: false, code: "refused", reason });

const rowsOf = (db: Database, orgId: OrgId) => db.select().from(job).where(inOrg(job.orgId, orgId));
const eventsOf = (db: Database, orgId: OrgId) =>
  db.select().from(jobEvent).where(inOrg(jobEvent.orgId, orgId));

// Unassigned jobs on the day, as a dispatcher left them.
async function waiting(db: Database, orgId: OrgId, count: number, day = DAY) {
  const window = { day, windowStartsAt: at("09:00", day), windowEndsAt: at("12:00", day) };
  for (let index = 0; index < count; index += 1) await insertJob(db, { orgId, ...window });
}

describe("bringInOrders", () => {
  test("writes a batch of unassigned same-day jobs, each created by the dispatcher", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const jobs = done(await press(tx, org));
      expect(jobs).toHaveLength(BATCH_SIZE);
      for (const created of jobs) {
        expect(created).toMatchObject({
          service: "same_day",
          status: "created",
          day: DAY,
          driver: null,
          scheduledStopAt: null,
          failureReason: null,
        });
        expect(created.windowEndsAt.getTime() - created.windowStartsAt.getTime()).toBe(
          SAME_DAY_WINDOW_MINUTES * MINUTE,
        );
        expect(parsePostcode(created.postcode)).toBe(created.postcode);
        expect(created.address).toMatch(/, Leeds$/);
        expect(created.customerName).toMatch(/^\S+ \S+$/);
      }

      const rows = await rowsOf(tx, org.orgId);
      expect(rows).toHaveLength(BATCH_SIZE);
      for (const row of rows) expect(row.location).toEqual(pointFor(row.postcode));
      const events = await eventsOf(tx, org.orgId);
      expect(events).toHaveLength(BATCH_SIZE);
      for (const event of events) {
        expect(event).toMatchObject({
          type: "create",
          actor: "dispatcher",
          actorUserId: org.userId,
          occurredAt: NOW,
        });
      }
      expect(new Set(events.map((event) => event.jobId))).toEqual(
        new Set(jobs.map((created) => created.id)),
      );
    });
  });

  test("windows start on a quarter hour, from the next one to an hour after it", async () => {
    await withRollback(async (tx) => {
      const now = at("12:07");
      const jobs = done(await press(tx, await createOrg(tx), { now }));
      for (const { windowStartsAt } of jobs) {
        expect(windowStartsAt.getTime() % (15 * MINUTE)).toBe(0);
        expect(windowStartsAt >= at("12:15")).toBe(true);
        expect(windowStartsAt <= at("13:15")).toBe(true);
      }
    });
  });

  test("soonest window first, numbered in that order after the day's highest", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await insertJob(tx, { orgId: org.orgId, reference: "NL-20261202-0041" });
      const jobs = done(await press(tx, org));
      const starts = jobs.map((created) => created.windowStartsAt.getTime());
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(jobs.map((created) => created.reference)).toEqual(
        [42, 43, 44, 45, 46].map((n) => `NL-20261202-00${String(n)}`),
      );
    });
  });

  test("near Leeds midnight, a window starting after it is tomorrow's", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const jobs = done(await press(tx, org, { now: at("23:50") }));
      for (const created of jobs) {
        const tomorrow = created.windowStartsAt >= at("00:00", TOMORROW);
        expect(created.day).toBe(tomorrow ? TOMORROW : DAY);
        expect(created.reference.startsWith(tomorrow ? "NL-20261203-" : "NL-20261202-")).toBe(true);
      }
      expect(jobs.some((created) => created.day === TOMORROW)).toBe(true);
    });
  });

  test("goes by the org's simulated time", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await tx.insert(simClock).values({
        orgId: org.orgId,
        anchorSimAt: at("12:00", TOMORROW),
        anchorWallAt: NOW,
      });
      const jobs = done(await press(tx, org));
      expect(jobs.every((created) => created.day === TOMORROW)).toBe(true);
      const events = await eventsOf(tx, org.orgId);
      expect(
        events.every((event) => event.occurredAt.getTime() === at("12:00", TOMORROW).getTime()),
      ).toBe(true);
    });
  });

  test("a dispatcher can act on its jobs", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const [first] = done(await press(tx, org));
      if (first === undefined) throw new Error("no orders");
      const result = await actOnJob(
        tx,
        org.orgId,
        { jobId: first.id, action: { type: "cancel" }, userId: org.userId, key: newKey() },
        NOW,
      );
      expect(result.ok).toBe(true);
    });
  });
});

describe("the limit on waiting jobs", () => {
  test("refuses a press that would take the day past it, changing nothing", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await waiting(tx, org.orgId, MAX_WAITING - BATCH_SIZE);
      done(await press(tx, org));
      const key = newKey();
      expect(await press(tx, org, { key })).toEqual(refused("too_many_waiting"));
      expect(await rowsOf(tx, org.orgId)).toHaveLength(MAX_WAITING);
      // The key is still free once the jobs no longer wait.
      await tx
        .update(job)
        .set({ status: "cancelled" })
        .where(inOrg(job.orgId, org.orgId, eq(job.status, "created")));
      expect(done(await press(tx, org, { key }))).toHaveLength(BATCH_SIZE);
    });
  });

  test("counts only unassigned jobs of the organisation, on the day", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      // Assigned, another day's, and another org's.
      for (let index = 0; index < MAX_WAITING; index += 1) {
        await insertJob(tx, { orgId: org.orgId, status: "cancelled" });
      }
      await waiting(tx, org.orgId, MAX_WAITING, "2026-12-01");
      await waiting(tx, (await createOrg(tx)).orgId, MAX_WAITING);
      done(await press(tx, org));
    });
  });

  test("the day is full after reference 9999", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      await insertJob(tx, { orgId: org.orgId, reference: "NL-20261202-9996", status: "cancelled" });
      expect(await press(tx, org)).toEqual(refused("day_full"));
      expect(await rowsOf(tx, org.orgId)).toHaveLength(1);
    });
  });
});

describe("the idempotency key", () => {
  test("a repeat answers with the same jobs as they now are, and makes none", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      const first = done(await press(tx, org, { key }));
      const [cancelled] = first;
      if (cancelled === undefined) throw new Error("no orders");
      await actOnJob(
        tx,
        org.orgId,
        { jobId: cancelled.id, action: { type: "cancel" }, userId: org.userId, key: newKey() },
        NOW,
      );
      const again = done(await press(tx, org, { key, now: at("20:00") }));
      expect(again.map((created) => created.id)).toEqual(first.map((created) => created.id));
      expect(again[0]?.status).toBe("cancelled");
      expect(await rowsOf(tx, org.orgId)).toHaveLength(BATCH_SIZE);
    });
  });

  test("cannot be shared with a job created or changed, either way round", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const [forOrders, forCreate] = [newKey(), newKey()];
      const [first] = done(await press(tx, org, { key: forOrders }));
      if (first === undefined) throw new Error("no orders");
      const create = (key: string) =>
        createJob(
          tx,
          org.orgId,
          {
            job: {
              service: "standard",
              windowStartsAt: at("14:00"),
              customerName: "Test Customer",
              address: "2 Test Road, Leeds",
              postcode: "LS6 2AB",
            },
            userId: org.userId,
            key,
          },
          NOW,
        );
      expect(await create(forOrders)).toEqual({ ok: false, code: "key_reused" });
      const cancel = await actOnJob(
        tx,
        org.orgId,
        { jobId: first.id, action: { type: "cancel" }, userId: org.userId, key: forOrders },
        NOW,
      );
      expect(cancel).toEqual({ ok: false, code: "key_reused" });
      expect((await create(forCreate)).ok).toBe(true);
      expect(await press(tx, org, { key: forCreate })).toEqual({ ok: false, code: "key_reused" });
    });
  });

  test("belongs to its organisation: another can use the same one for its own batch", async () => {
    await withRollback(async (tx) => {
      const [mine, theirs] = [await createOrg(tx), await createOrg(tx)];
      const key = newKey();
      const ours = done(await press(tx, mine, { key }));
      const others = done(await press(tx, theirs, { key }));
      const ids = new Set([...ours, ...others].map((created) => created.id));
      expect(ids.size).toBe(2 * BATCH_SIZE);
      expect(await rowsOf(tx, mine.orgId)).toHaveLength(BATCH_SIZE);
      expect(await rowsOf(tx, theirs.orgId)).toHaveLength(BATCH_SIZE);
    });
  });

  test("goes with its jobs, so after a reseed the same request makes a new batch", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      const key = newKey();
      const first = done(await press(tx, org, { key }));
      // As a reseed does.
      await tx.delete(job).where(inOrg(job.orgId, org.orgId));
      expect(
        await tx.select().from(idempotencyKey).where(inOrg(idempotencyKey.orgId, org.orgId)),
      ).toEqual([]);
      expect(
        await tx.select().from(idempotencyKeyJob).where(inOrg(idempotencyKeyJob.orgId, org.orgId)),
      ).toEqual([]);
      const second = done(await press(tx, org, { key }));
      expect(second.map((created) => created.id)).not.toEqual(first.map((created) => created.id));
    });
  });

  test("an expired key lets go of its batch", async () => {
    await withRollback(async (tx) => {
      const org = await createOrg(tx);
      done(await press(tx, org));
      // A day later, any use of a key drops the expired ones.
      done(await press(tx, org, { now: new Date(NOW.getTime() + 25 * 60 * MINUTE) }));
      expect(
        await tx.select().from(idempotencyKeyJob).where(inOrg(idempotencyKeyJob.orgId, org.orgId)),
      ).toHaveLength(BATCH_SIZE);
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

  test("the same press sent twice makes one batch, and both get it", async () => {
    await committed(async (org) => {
      const key = newKey();
      const results = await Promise.all([1, 2].map(() => press(testDb.db, org, { key })));
      const [a, b] = results.map((result) => done(result).map((created) => created.id));
      expect(a).toEqual(b ?? []);
      expect(await rowsOf(testDb.db, org.orgId)).toHaveLength(BATCH_SIZE);
      expect(await eventsOf(testDb.db, org.orgId)).toHaveLength(BATCH_SIZE);
    });
  });

  test("presses at the same moment get references of their own", async () => {
    await committed(async (org) => {
      const results = await Promise.all([1, 2, 3].map(() => press(testDb.db, org)));
      const references = results.flatMap((result) =>
        done(result).map((created) => created.reference),
      );
      expect(new Set(references).size).toBe(3 * BATCH_SIZE);
    });
  });
});
