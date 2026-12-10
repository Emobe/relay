import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { findMembership } from "@relay/db/members";
import type { OrgId } from "@relay/db/org-scope";
import { user } from "@relay/db/schema";
import { advanceOrg } from "@relay/db/sim";
import {
  createJob,
  createJobEvent,
  createShift,
  DAY,
  onVan,
  type Tx,
  withRollback,
} from "@relay/db/testing";
import type { CatchUp } from "./catch-up.ts";
import { MAX_LIMIT } from "./jobs.ts";
import {
  ana,
  type App,
  appFor,
  appOn,
  ben,
  expectTenantIsolated,
  type Person,
  send,
  signUp,
  twoOrgs,
} from "./tenancy-testing.ts";
import { signedOut } from "./testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

interface JobBody {
  id: string;
  reference: string;
  status: string;
  driver: { id: string; name: string } | null;
}

interface DetailBody extends JobBody {
  failureReason: string | null;
  proofOfDelivery: { recipientName: string; signature: string } | null;
  events: {
    type: string;
    occurredAt: string;
    actor: string;
    dispatcherName: string | null;
    failureReason: string | null;
  }[];
}

interface ListBody {
  jobs: JobBody[];
  nextCursor: string | null;
}

afterEach(() => {
  mock.restore();
});

// Filtered here: apps/api reaches the tables only through @relay/db.
async function orgOf(tx: Tx, who: Person): Promise<{ orgId: OrgId; userId: string }> {
  const row = (await tx.select().from(user)).find((found) => found.email === who.email);
  const membership = row === undefined ? undefined : await findMembership(tx, row.id);
  if (row === undefined || membership === undefined) throw new Error("not signed up");
  return { orgId: membership.orgId, userId: row.id };
}

// A van on shift on DAY with one job on it, and one job waiting.
async function twoJobs(tx: Tx, orgId: OrgId) {
  const { driverId } = await createShift(tx, { orgId });
  const onTheVan = await createJob(tx, { orgId, ...onVan(driverId) });
  const waiting = await createJob(tx, { orgId });
  return { driverId, onTheVan, waiting };
}

async function listOf(app: App, cookie: string, query = ""): Promise<ListBody> {
  const res = await send(app, "GET", `/jobs${query}`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as ListBody;
}

async function detailOf(app: App, cookie: string, id: string): Promise<DetailBody> {
  const res = await send(app, "GET", `/jobs/${id}`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as DetailBody;
}

// The job's creation at 05:00 and its assignment by the user at 06:00 on DAY.
async function createdAndAssigned(tx: Tx, orgId: OrgId, jobId: string, userId: string) {
  await createJobEvent(tx, { orgId, jobId, occurredAt: new Date(`${DAY}T05:00:00Z`) });
  await createJobEvent(tx, {
    orgId,
    jobId,
    type: "assign",
    actor: "dispatcher",
    actorUserId: userId,
    occurredAt: new Date(`${DAY}T06:00:00Z`),
  });
}

const ids = (body: ListBody) => body.jobs.map((row) => row.id).sort();

// A catch-up that records each org it was asked for.
function recording() {
  const calls: OrgId[] = [];
  const catchUp: CatchUp = {
    run: (orgId) => {
      calls.push(orgId);
      return Promise.resolve();
    },
  };
  return { calls, catchUp };
}

describe("GET /jobs", () => {
  test("lists the organisation's jobs with their drivers, filtered and a page at a time", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const { orgId } = await orgOf(tx, ana);
      const { driverId, onTheVan, waiting } = await twoJobs(tx, orgId);

      const all = await listOf(app, cookie);
      expect(ids(all)).toEqual([onTheVan.id, waiting.id].sort());
      expect(all.nextCursor).toBeNull();
      const vanJob = all.jobs.find((row) => row.id === onTheVan.id);
      expect(vanJob?.driver).toEqual({ id: driverId, name: "Test Driver" });

      expect(ids(await listOf(app, cookie, "?status=created"))).toEqual([waiting.id]);
      expect(ids(await listOf(app, cookie, "?status=assigned,failed"))).toEqual([onTheVan.id]);
      expect(ids(await listOf(app, cookie, `?driverId=${driverId}`))).toEqual([onTheVan.id]);
      expect(ids(await listOf(app, cookie, `?day=${DAY}`))).toHaveLength(2);
      expect(ids(await listOf(app, cookie, "?day=2026-12-01"))).toEqual([]);
      expect(ids(await listOf(app, cookie, `?search=${waiting.reference.slice(3)}`))).toEqual([
        waiting.id,
      ]);

      const first = await listOf(app, cookie, "?limit=1");
      expect(first.jobs).toHaveLength(1);
      expect(first.nextCursor).not.toBeNull();
      const second = await listOf(app, cookie, `?limit=1&cursor=${first.nextCursor ?? ""}`);
      expect(second.nextCursor).toBeNull();
      expect([...ids(first), ...ids(second)].sort()).toEqual(ids(all));
    });
  });

  test("is 401 without a session, before any check of the query", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      for (const query of ["", "?status=nope"]) {
        const res = await send(app, "GET", `/jobs${query}`);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ status: "unauthenticated" });
      }
    });
  });

  test("is 400 naming the field for each invalid filter, cursor or limit", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const cases: [string, string][] = [
        ["status=nope", "status"],
        ["status=created,", "status"],
        ["driverId=nope", "driverId"],
        ["day=2026-13-01", "day"],
        ["day=yesterday", "day"],
        ["search=%20%20", "search"],
        [`search=${"x".repeat(101)}`, "search"],
        ["cursor=junk", "cursor"],
        [`cursor=${Buffer.from('{"day":"2026-12-02"}').toString("base64url")}`, "cursor"],
        ["limit=0", "limit"],
        [`limit=${String(MAX_LIMIT + 1)}`, "limit"],
        ["limit=abc", "limit"],
      ];
      for (const [query, field] of cases) {
        const res = await send(app, "GET", `/jobs?${query}`, { cookie });
        expect({ query, status: res.status }).toEqual({ query, status: 400 });
        expect(await res.json()).toEqual({ status: "invalid_request", fields: [field] });
      }
    });
  });

  test("is 404 not_found for a driver that exists nowhere", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const res = await send(app, "GET", `/jobs?driverId=${UNKNOWN_ID}`, { cookie });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ status: "not_found" });
    });
  });
});

describe("GET /jobs tenancy", () => {
  test("each organisation lists only its own jobs, whatever the filter or cursor", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const alphaJobs = await twoJobs(tx, (await orgOf(tx, ana)).orgId);
      const betaJobs = await twoJobs(tx, (await orgOf(tx, ben)).orgId);

      expect(ids(await listOf(app, alpha))).toEqual(
        [alphaJobs.onTheVan.id, alphaJobs.waiting.id].sort(),
      );
      expect(ids(await listOf(app, beta))).toEqual(
        [betaJobs.onTheVan.id, betaJobs.waiting.id].sort(),
      );
      const search = `?search=${alphaJobs.waiting.reference}`;
      expect(ids(await listOf(app, beta, search))).toEqual([]);
      expect(ids(await listOf(app, beta, `?day=${DAY}&status=created`))).toEqual([
        betaJobs.waiting.id,
      ]);

      // Alpha's cursor shows Beta only Beta's jobs.
      const page = await listOf(app, alpha, "?limit=1");
      const fromAlpha = await listOf(app, beta, `?cursor=${page.nextCursor ?? ""}`);
      for (const row of fromAlpha.jobs) {
        expect([betaJobs.onTheVan.id, betaJobs.waiting.id]).toContain(row.id);
      }
    });
  });

  test("another organisation's driver is a 404, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const { driverId } = await twoJobs(tx, (await orgOf(tx, ana)).orgId);
      await expectTenantIsolated(app, {
        path: `/jobs?driverId=${driverId}`,
        missingPath: `/jobs?driverId=${UNKNOWN_ID}`,
        owner: alpha,
        other: beta,
      });
    });
  });

  test("responses carry no org id, tracking token or internal field names (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      const { orgId, userId } = await orgOf(tx, ana);
      const { onTheVan } = await twoJobs(tx, orgId);
      const res = await send(app, "GET", "/jobs?limit=1", { cookie: alpha });
      const text = await res.text();

      for (const hidden of ["orgId", "org_id", "tracking", "token", "createdAt", "updatedAt"]) {
        expect(text).not.toContain(hidden);
      }
      expect(text).not.toContain(orgId);
      expect(text).not.toContain(userId);
      expect(text).not.toContain(onTheVan.trackingToken);
    });
  });
});

describe("GET /jobs catch-up", () => {
  // These requests never reach the database.
  const unusedDb = {} as Database;

  test("catches nothing up without a session", async () => {
    const { calls, catchUp } = recording();
    const res = await appFor(signedOut, unusedDb, catchUp).request("/jobs");
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("lists a job the simulation has moved on since it was last read", async () => {
    spyOn(console, "log").mockImplementation(() => undefined);
    await withRollback(async (tx) => {
      const noon = new Date(`${DAY}T12:00:00Z`);
      const catchUp: CatchUp = {
        run: async (orgId) => {
          await advanceOrg(tx, orgId, { minIntervalMs: 0, wallNow: noon });
        },
      };
      const app = appOn(tx, catchUp);
      const cookie = await signUp(app, ana);
      const { orgId, userId } = await orgOf(tx, ana);
      // Assigned at 06:00 with a stop at 10:00: finished by noon.
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, { orgId, ...onVan(driverId) });
      await createdAndAssigned(tx, orgId, row.id, userId);

      const [listed] = (await listOf(app, cookie)).jobs;
      expect(listed?.id).toBe(row.id);
      expect(["delivered", "failed"]).toContain(listed?.status ?? "");
    });
  });
});

describe("GET /jobs/{id}", () => {
  test("shows the job with its history and proof of delivery", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const { orgId, userId } = await orgOf(tx, ana);
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, {
        orgId,
        ...onVan(driverId),
        status: "delivered",
        podRecipientName: "Rosa Lumb",
        podSignature: "M10 17 L46 38",
      });
      await createdAndAssigned(tx, orgId, row.id, userId);
      await createJobEvent(tx, {
        orgId,
        jobId: row.id,
        type: "deliver",
        occurredAt: new Date(`${DAY}T10:03:00Z`),
      });

      const body: unknown = await detailOf(app, cookie, row.id);
      expect(body).toEqual({
        id: row.id,
        reference: row.reference,
        customerName: "Test Customer",
        address: "2 Test Road, Leeds",
        postcode: "LS6 2AA",
        service: "standard",
        day: DAY,
        windowStartsAt: `${DAY}T09:00:00.000Z`,
        windowEndsAt: `${DAY}T12:00:00.000Z`,
        status: "delivered",
        failureReason: null,
        scheduledStopAt: `${DAY}T10:00:00.000Z`,
        driver: { id: driverId, name: "Test Driver" },
        proofOfDelivery: { recipientName: "Rosa Lumb", signature: "M10 17 L46 38" },
        events: [
          {
            type: "create",
            occurredAt: `${DAY}T05:00:00.000Z`,
            actor: "system",
            dispatcherName: null,
            failureReason: null,
          },
          {
            type: "assign",
            occurredAt: `${DAY}T06:00:00.000Z`,
            actor: "dispatcher",
            dispatcherName: ana.name,
            failureReason: null,
          },
          {
            type: "deliver",
            occurredAt: `${DAY}T10:03:00.000Z`,
            actor: "system",
            dispatcherName: null,
            failureReason: null,
          },
        ],
      });
    });
  });

  test("a job nobody has taken has no driver and no proof", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const { orgId } = await orgOf(tx, ana);
      const { waiting } = await twoJobs(tx, orgId);

      const body = await detailOf(app, cookie, waiting.id);
      expect(body.status).toBe("created");
      expect(body.driver).toBeNull();
      expect(body.proofOfDelivery).toBeNull();
    });
  });

  test("is 401 without a session, before any check of the id", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      for (const id of [UNKNOWN_ID, "nope"]) {
        const res = await send(app, "GET", `/jobs/${id}`);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ status: "unauthenticated" });
      }
    });
  });

  test("is 400 for an id that is not a uuid, and 404 for one that exists nowhere", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);

      const invalid = await send(app, "GET", "/jobs/nope", { cookie });
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({ status: "invalid_request", fields: ["id"] });

      const missing = await send(app, "GET", `/jobs/${UNKNOWN_ID}`, { cookie });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ status: "not_found" });
    });
  });

  test("another organisation's job is a 404, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const { onTheVan } = await twoJobs(tx, (await orgOf(tx, ana)).orgId);
      await expectTenantIsolated(app, {
        path: `/jobs/${onTheVan.id}`,
        missingPath: `/jobs/${UNKNOWN_ID}`,
        owner: alpha,
        other: beta,
      });
    });
  });

  test("carries no org id, user id, tracking token or internal field names (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const { orgId, userId } = await orgOf(tx, ana);
      const { onTheVan } = await twoJobs(tx, orgId);
      await createdAndAssigned(tx, orgId, onTheVan.id, userId);
      const res = await send(app, "GET", `/jobs/${onTheVan.id}`, { cookie });
      const text = await res.text();

      for (const hidden of [
        "orgId",
        "org_id",
        "actorUserId",
        "jobId",
        "tracking",
        "token",
        "createdAt",
        "updatedAt",
      ]) {
        expect(text).not.toContain(hidden);
      }
      expect(text).toContain(ana.name);
      expect(text).not.toContain(ana.email);
      expect(text).not.toContain(orgId);
      expect(text).not.toContain(userId);
      expect(text).not.toContain(onTheVan.trackingToken);
    });
  });

  test("catches nothing up without a session", async () => {
    const { calls, catchUp } = recording();
    const res = await appFor(signedOut, {} as Database, catchUp).request(`/jobs/${UNKNOWN_ID}`);
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("shows what the simulation has done since the job was last read", async () => {
    spyOn(console, "log").mockImplementation(() => undefined);
    await withRollback(async (tx) => {
      const noon = new Date(`${DAY}T12:00:00Z`);
      const catchUp: CatchUp = {
        run: async (orgId) => {
          await advanceOrg(tx, orgId, { minIntervalMs: 0, wallNow: noon });
        },
      };
      const app = appOn(tx, catchUp);
      const cookie = await signUp(app, ana);
      const { orgId, userId } = await orgOf(tx, ana);
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, { orgId, ...onVan(driverId) });
      await createdAndAssigned(tx, orgId, row.id, userId);

      const body = await detailOf(app, cookie, row.id);
      const types = body.events.map((event) => event.type);
      expect(types.slice(0, 4)).toEqual(["create", "assign", "pick_up", "start_delivery"]);
      // The outcome depends on the random reference: both agree with the job.
      const last = body.events.at(-1);
      expect(types).toHaveLength(5);
      expect(last?.type).toBe(body.status === "failed" ? "fail" : "deliver");
      expect(last?.failureReason).toBe(body.failureReason);
      expect(body.proofOfDelivery === null).toBe(body.status === "failed");
    });
  });
});
