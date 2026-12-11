import { describe, expect, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { findMembership } from "@relay/db/members";
import type { OrgId } from "@relay/db/org-scope";
import { user } from "@relay/db/schema";
import { createJob, createShift, onVan, type Tx, withRollback } from "@relay/db/testing";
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
import { signedOut, WEB_ORIGIN } from "./testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const ACTIONS = ["assign", "unassign", "cancel"] as const;
// Far ahead, because the routes run on the wall clock: its shift has not begun.
const DAY = "2099-01-08";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);
const onDay = { day: DAY, windowStartsAt: at("09:00"), windowEndsAt: at("12:00") };
const newKey = () => crypto.randomUUID();

interface DetailBody {
  id: string;
  status: string;
  scheduledStopAt: string | null;
  driver: { id: string; name: string } | null;
  events: { type: string; actor: string; dispatcherName: string | null }[];
}

// Filtered here: apps/api reaches the tables only through @relay/db.
async function orgOf(tx: Tx, who: Person): Promise<{ orgId: OrgId; userId: string }> {
  const row = (await tx.select().from(user)).find((found) => found.email === who.email);
  const membership = row === undefined ? undefined : await findMembership(tx, row.id);
  if (row === undefined || membership === undefined) throw new Error("not signed up");
  return { orgId: membership.orgId, userId: row.id };
}

// A van on shift with one job on it, and one job waiting.
async function twoJobs(tx: Tx, orgId: OrgId) {
  const { driverId } = await createShift(tx, {
    orgId,
    day: DAY,
    startsAt: at("07:00"),
    endsAt: at("17:00"),
  });
  const onTheVan = await createJob(tx, {
    orgId,
    ...onDay,
    ...onVan(driverId),
    scheduledStopAt: at("10:00"),
  });
  const waiting = await createJob(tx, { orgId, ...onDay });
  return { driverId, onTheVan, waiting };
}

const post = (
  app: App,
  cookie: string,
  path: string,
  { body, key = newKey() }: { body?: unknown; key?: string } = {},
) => send(app, "POST", path, { body, cookie, origin: WEB_ORIGIN, idempotencyKey: key });

async function signedIn(tx: Tx) {
  const app = appOn(tx);
  const cookie = await signUp(app, ana);
  const { orgId, userId } = await orgOf(tx, ana);
  return { app, cookie, orgId, userId, ...(await twoJobs(tx, orgId)) };
}

describe("POST /jobs/{id}/assign, unassign and cancel", () => {
  test("take the action and answer with the job, as GET /jobs/{id} gives it", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, driverId, waiting } = await signedIn(tx);
      const path = `/jobs/${waiting.id}`;

      const assigned = await post(app, cookie, `${path}/assign`, { body: { driverId } });
      expect(assigned.status).toBe(200);
      const body = (await assigned.json()) as DetailBody;
      expect(body).toMatchObject({
        id: waiting.id,
        status: "assigned",
        // 20 minutes after the van's one other stop.
        scheduledStopAt: at("10:20").toISOString(),
        driver: { id: driverId, name: "Test Driver" },
        events: [{ type: "assign", actor: "dispatcher", dispatcherName: ana.name }],
      });
      const read = await send(app, "GET", path, { cookie });
      expect(await read.json()).toEqual(body);

      const unassigned = await post(app, cookie, `${path}/unassign`);
      expect(unassigned.status).toBe(200);
      expect(await unassigned.json()).toMatchObject({ status: "created", driver: null });

      const cancelled = await post(app, cookie, `${path}/cancel`);
      expect(cancelled.status).toBe(200);
      expect(await cancelled.json()).toMatchObject({ status: "cancelled" });
    });
  });

  test("409 with the reason and the job's status when refused", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, orgId, driverId, onTheVan, waiting } = await signedIn(tx);
      const resting = await createShift(tx, { orgId });

      const cases = [
        [onTheVan.id, driverId, "invalid_from_status", "assigned"],
        [waiting.id, resting.driverId, "driver_not_on_shift", "created"],
      ] as const;
      for (const [id, driver, reason, jobStatus] of cases) {
        const res = await post(app, cookie, `/jobs/${id}/assign`, { body: { driverId: driver } });
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ status: "refused", reason, jobStatus });
      }

      const full = await createShift(tx, {
        orgId,
        day: DAY,
        startsAt: at("07:00"),
        endsAt: at("08:00"),
      });
      const res = await post(app, cookie, `/jobs/${waiting.id}/assign`, {
        body: { driverId: full.driverId },
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ reason: "no_time_left" });
    });
  });

  test("a retry with its key is 200 and changes nothing; another use of the key is 422", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, driverId, waiting } = await signedIn(tx);
      const path = `/jobs/${waiting.id}`;
      const key = newKey();
      const first = await post(app, cookie, `${path}/assign`, { body: { driverId }, key });
      const again = await post(app, cookie, `${path}/assign`, { body: { driverId }, key });
      expect([first.status, again.status]).toEqual([200, 200]);
      const body = (await again.json()) as DetailBody;
      expect(body.events).toHaveLength(1);
      expect(await first.json()).toEqual(body);

      const other = await post(app, cookie, `${path}/unassign`, { key });
      expect(other.status).toBe(422);
      expect(await other.json()).toEqual({ status: "idempotency_key_reused" });
    });
  });

  test("400 naming the field for a bad id, key or driver", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, driverId, waiting } = await signedIn(tx);
      for (const action of ACTIONS) {
        const path = `/jobs/${waiting.id}/${action}`;
        const body = action === "assign" ? { driverId } : undefined;
        const noKey = await send(app, "POST", path, { cookie, body, origin: WEB_ORIGIN });
        const badKey = await post(app, cookie, path, { body, key: "nope" });
        for (const res of [noKey, badKey]) {
          expect(res.status).toBe(400);
          expect(await res.json()).toEqual({
            status: "invalid_request",
            fields: ["idempotency-key"],
          });
        }
        const badId = await post(app, cookie, `/jobs/nope/${action}`, { body });
        expect(badId.status).toBe(400);
        expect(await badId.json()).toEqual({ status: "invalid_request", fields: ["id"] });
      }
      for (const body of [{}, { driverId: "nope" }]) {
        const res = await post(app, cookie, `/jobs/${waiting.id}/assign`, { body });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ status: "invalid_request", fields: ["driverId"] });
      }
      const read = await send(app, "GET", `/jobs/${waiting.id}`, { cookie });
      expect(await read.json()).toMatchObject({ status: "created", events: [] });
    });
  });

  test("401 without a session, before any check of the request", async () => {
    // These requests never reach the database.
    const app = appFor(signedOut, {} as Database);
    for (const action of ACTIONS) {
      const res = await send(app, "POST", `/jobs/nope/${action}`, { origin: WEB_ORIGIN });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ status: "unauthenticated" });
    }
  });

  test("403 from a page on another origin", async () => {
    const app = appFor(signedOut, {} as Database);
    for (const action of ACTIONS) {
      const res = await send(app, "POST", `/jobs/${UNKNOWN_ID}/${action}`, {
        origin: "https://elsewhere.example",
      });
      expect(res.status).toBe(403);
    }
  });

  test("carry no org id, user id, tracking token or internal field names (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, orgId, userId, driverId, waiting } = await signedIn(tx);
      const res = await post(app, cookie, `/jobs/${waiting.id}/assign`, { body: { driverId } });
      const text = await res.text();
      for (const hidden of [
        "orgId",
        "org_id",
        "actorUserId",
        "jobId",
        "tracking",
        "createdAt",
        "updatedAt",
        orgId,
        userId,
        waiting.trackingToken,
      ]) {
        expect(text).not.toContain(hidden);
      }
    });
  });
});

describe("tenancy", () => {
  test("another organisation's job is a 404 for every action, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const alphas = await twoJobs(tx, (await orgOf(tx, ana)).orgId);
      const betas = await twoJobs(tx, (await orgOf(tx, ben)).orgId);
      // In this order alpha's own request succeeds each time. Beta names a
      // driver of its own where one is needed, so only the job is foreign.
      for (const action of ["assign", "unassign", "cancel"] as const) {
        for (const id of [alphas.waiting.id, UNKNOWN_ID]) {
          const res = await post(app, beta, `/jobs/${id}/${action}`, {
            body: action === "assign" ? { driverId: betas.driverId } : undefined,
          });
          expect(res.status).toBe(404);
        }
        await expectTenantIsolated(app, {
          method: "POST",
          path: `/jobs/${alphas.waiting.id}/${action}`,
          missingPath: `/jobs/${UNKNOWN_ID}/${action}`,
          body: action === "assign" ? { driverId: alphas.driverId } : undefined,
          idempotencyKey: newKey(),
          owner: alpha,
          other: beta,
        });
      }
    });
  });

  test("another organisation's driver is a 404, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const alphas = await twoJobs(tx, (await orgOf(tx, ana)).orgId);
      const betas = await twoJobs(tx, (await orgOf(tx, ben)).orgId);
      const path = `/jobs/${alphas.waiting.id}/assign`;
      const foreign = await post(app, alpha, path, { body: { driverId: betas.driverId } });
      const unknown = await post(app, alpha, path, { body: { driverId: UNKNOWN_ID } });
      expect([foreign.status, unknown.status]).toEqual([404, 404]);
      expect(await foreign.text()).toBe(await unknown.text());

      const read = await send(app, "GET", `/jobs/${alphas.waiting.id}`, { cookie: alpha });
      expect(await read.json()).toMatchObject({ status: "created", events: [] });
      const theirs = await send(app, "GET", `/jobs/${betas.waiting.id}`, { cookie: beta });
      expect(await theirs.json()).toMatchObject({ status: "created", events: [] });
    });
  });
});
