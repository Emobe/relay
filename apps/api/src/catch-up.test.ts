import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { inOrg, type OrgId } from "@relay/db/org-scope";
import { job, jobEvent, simClock } from "@relay/db/schema";
import { advanceOrg, type AdvanceResult } from "@relay/db/sim";
import type { JobActionType } from "@relay/shared/jobs";
import {
  createJob,
  createJobEvent,
  createShift,
  DAY,
  fakeOrgId,
  onVan,
  withRollback,
} from "@relay/db/testing";
import { createAccounts } from "./auth/accounts.ts";
import { createAuth } from "./auth/auth.ts";
import { type Advance, CATCH_UP_INTERVAL_MS, createCatchUp } from "./catch-up.ts";
import { ana, appFor, ben, send, signUp, TEST_SECRET, testDemo } from "./tenancy-testing.ts";
import { signedIn, signedOut, WEB_ORIGIN } from "./testing.ts";

const ORG_A = fakeOrgId("00000000-0000-4000-8000-00000000000a");
const ORG_B = fakeOrgId("00000000-0000-4000-8000-00000000000b");
const DONE: AdvanceResult = { skipped: true };

// An advance that records each org it was asked for.
function counting(result: () => Promise<AdvanceResult> = () => Promise.resolve(DONE)) {
  const calls: OrgId[] = [];
  const advance: Advance = (orgId) => {
    calls.push(orgId);
    return result();
  };
  return { calls, advance };
}

// A wall clock the test moves by hand.
function fakeClock(start = 1_000_000) {
  let at = start;
  return {
    now: () => at,
    pass: (ms: number) => {
      at += ms;
    },
  };
}

const quietErrors = () => spyOn(console, "error").mockImplementation(() => undefined);
const quietLogs = () => spyOn(console, "log").mockImplementation(() => undefined);

afterEach(() => {
  mock.restore();
});

describe("createCatchUp", () => {
  test("asks once, not again within 30 seconds, then again after", async () => {
    const { calls, advance } = counting();
    const clock = fakeClock();
    const catchUp = createCatchUp(advance, { now: clock.now });

    await catchUp.run(ORG_A);
    clock.pass(CATCH_UP_INTERVAL_MS - 1);
    await catchUp.run(ORG_A);
    expect(calls).toEqual([ORG_A]);

    clock.pass(1);
    await catchUp.run(ORG_A);
    expect(calls).toEqual([ORG_A, ORG_A]);
  });

  test("requests during a catch-up wait for that one instead of starting another", async () => {
    const pending = Promise.withResolvers<AdvanceResult>();
    const { calls, advance } = counting(() => pending.promise);
    const clock = fakeClock();
    const catchUp = createCatchUp(advance, { now: clock.now });

    let settled = 0;
    const first = catchUp.run(ORG_A).then(() => settled++);
    // Even past the interval, a running catch-up is joined, not repeated.
    clock.pass(CATCH_UP_INTERVAL_MS);
    const second = catchUp.run(ORG_A).then(() => settled++);
    await Promise.resolve();
    expect(settled).toBe(0);

    pending.resolve(DONE);
    await Promise.all([first, second]);
    expect(settled).toBe(2);
    expect(calls).toEqual([ORG_A]);
  });

  test("each org has its own interval", async () => {
    const { calls, advance } = counting();
    const catchUp = createCatchUp(advance, { now: fakeClock().now });

    await catchUp.run(ORG_A);
    await catchUp.run(ORG_B);
    await catchUp.run(ORG_A);
    expect(calls).toEqual([ORG_A, ORG_B]);
  });

  test("a failure is logged, never rejects, and waits out the interval", async () => {
    const errors = quietErrors();
    const { calls, advance } = counting(() => Promise.reject(new Error("database is down")));
    const clock = fakeClock();
    const catchUp = createCatchUp(advance, { now: clock.now });

    // Resolves: a rejection would fail the test here.
    await catchUp.run(ORG_A);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain("catch-up failed");
    await catchUp.run(ORG_A);
    expect(calls).toEqual([ORG_A]);

    clock.pass(CATCH_UP_INTERVAL_MS);
    await catchUp.run(ORG_A);
    expect(calls).toEqual([ORG_A, ORG_A]);
  });

  test("logs the time and number of changes of a catch-up that did work", async () => {
    const logs = quietLogs();
    const simulatedAt = new Date("2026-12-02T12:00:00Z");
    const changes = [{ id: "j", status: "delivered" as const, at: simulatedAt }];
    const { advance } = counting(() => Promise.resolve({ skipped: false, simulatedAt, changes }));
    await createCatchUp(advance).run(ORG_A);
    expect(String(logs.mock.calls[0]?.[0])).toContain(
      "to 2026-12-02T12:00:00.000Z: 1 job changes in",
    );
  });
});

describe("GET /me catch-up", () => {
  // These requests never reach the database.
  const unusedDb = {} as Database;

  test("is 401 without a session, and catches nothing up", async () => {
    const { calls, advance } = counting();
    const res = await appFor(signedOut, unusedDb, createCatchUp(advance)).request("/me");
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("still answers when the catch-up fails", async () => {
    quietErrors();
    const { calls, advance } = counting(() => Promise.reject(new Error("database is down")));
    const res = await appFor(signedIn, unusedDb, createCatchUp(advance)).request("/me");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { name: "Test Dispatcher", email: "dispatcher@example.test" },
      organisation: { name: "Test Couriers" },
    });
    expect(calls).toHaveLength(1);
  });
});

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const NOON = new Date(`${DAY}T12:00:00Z`);

// One van on shift on DAY from 07:00 with one stop at 10:00, assigned at 06:00
// by the org's dispatcher: by noon the simulation has finished it.
async function vanWithOneStop(db: Database, orgId: OrgId, userId: string) {
  const { driverId } = await createShift(db, { orgId });
  const row = await createJob(db, { orgId, ...onVan(driverId) });
  await createJobEvent(db, { orgId, jobId: row.id, occurredAt: new Date(`${DAY}T05:00:00Z`) });
  await createJobEvent(db, {
    orgId,
    jobId: row.id,
    type: "assign",
    actor: "dispatcher",
    actorUserId: userId,
    occurredAt: new Date(`${DAY}T06:00:00Z`),
  });
}

async function stateOf(db: Database, orgId: OrgId) {
  const jobs = await db.select({ status: job.status }).from(job).where(inOrg(job.orgId, orgId));
  const events = await db
    .select({ type: jobEvent.type, actor: jobEvent.actor })
    .from(jobEvent)
    .where(inOrg(jobEvent.orgId, orgId));
  const clocks = await db
    .select({ advancedAt: simClock.advancedAt })
    .from(simClock)
    .where(inOrg(simClock.orgId, orgId));
  return { statuses: jobs.map((row) => row.status), events, clocks };
}

describe("GET /me catch-up on Postgres", () => {
  test("advances the signed-in org once per 30 seconds, and leaves other orgs alone", async () => {
    quietLogs();
    await withRollback(async (tx) => {
      const clock = fakeClock(NOON.getTime());
      const calls: OrgId[] = [];
      const catchUp = createCatchUp(
        (orgId) => {
          calls.push(orgId);
          return advanceOrg(tx, orgId, {
            minIntervalMs: CATCH_UP_INTERVAL_MS,
            wallNow: new Date(clock.now()),
          });
        },
        { now: clock.now },
      );
      const auth = createAuth({ db: tx, webOrigin: WEB_ORIGIN, secret: TEST_SECRET });
      const accounts = createAccounts(auth, tx, testDemo);
      const app = appFor(accounts, tx, catchUp);

      const people = [];
      for (const who of [ana, ben]) {
        const cookie = await signUp(app, who);
        const principal = await accounts.current(new Headers({ cookie }));
        if (principal === undefined) throw new Error("no session after sign-up");
        await vanWithOneStop(tx, principal.orgId, principal.userId);
        people.push({ cookie, orgId: principal.orgId });
      }
      const [alpha, beta] = people;
      if (alpha === undefined || beta === undefined) throw new Error("two orgs expected");

      const before = await stateOf(tx, beta.orgId);
      expect((await send(app, "GET", "/me", { cookie: alpha.cookie })).status).toBe(200);

      const moved = await stateOf(tx, alpha.orgId);
      const [status] = moved.statuses;
      expect(moved.statuses).toHaveLength(1);
      expect(status === "delivered" || status === "failed").toBe(true);
      const outcome: JobActionType = status === "delivered" ? "deliver" : "fail";
      const expectedTypes: JobActionType[] = ["pick_up", "start_delivery", outcome];
      // The simulation's moves, leaving out the create event the test wrote.
      const system = moved.events.filter(
        (event) => event.actor === "system" && event.type !== "create",
      );
      expect(system.map((event) => event.type).sort()).toEqual(expectedTypes.sort());
      expect(moved.clocks).toEqual([{ advancedAt: NOON }]);
      // The other org's job, events and (missing) clock are as they were.
      expect(await stateOf(tx, beta.orgId)).toEqual(before);
      expect(before.statuses).toEqual(["assigned"]);
      expect(before.clocks).toEqual([]);

      clock.pass(CATCH_UP_INTERVAL_MS - 1);
      expect((await send(app, "GET", "/me", { cookie: alpha.cookie })).status).toBe(200);
      expect(calls).toEqual([alpha.orgId]);
      expect((await stateOf(tx, alpha.orgId)).clocks).toEqual([{ advancedAt: NOON }]);

      clock.pass(1);
      expect((await send(app, "GET", "/me", { cookie: alpha.cookie })).status).toBe(200);
      expect(calls).toEqual([alpha.orgId, alpha.orgId]);
      expect((await stateOf(tx, alpha.orgId)).clocks).toEqual([
        { advancedAt: new Date(NOON.getTime() + CATCH_UP_INTERVAL_MS) },
      ]);
    });
  });
});
