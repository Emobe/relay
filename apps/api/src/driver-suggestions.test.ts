import { describe, expect, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { findMembership } from "@relay/db/members";
import type { OrgId } from "@relay/db/org-scope";
import { user } from "@relay/db/schema";
import {
  createDepot,
  createDriver,
  createJob,
  createShift,
  onVan,
  STATION,
  type Tx,
  withRollback,
} from "@relay/db/testing";
import {
  ana,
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
// Far ahead, because the routes run on the wall clock: its shift has not begun.
const DAY = "2099-01-08";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);
const onDay = { day: DAY, windowStartsAt: at("09:00"), windowEndsAt: at("12:00") };
const path = (jobId: string) => `/jobs/${jobId}/suggested-drivers`;

interface Body {
  drivers: { id: string; name: string; distanceMetres: number; scheduledStopAt: string }[];
}

// Filtered here: apps/api reaches the tables only through @relay/db.
async function orgOf(tx: Tx, who: Person): Promise<OrgId> {
  const row = (await tx.select().from(user)).find((found) => found.email === who.email);
  const membership = row === undefined ? undefined : await findMembership(tx, row.id);
  if (membership === undefined) throw new Error("not signed up");
  return membership.orgId;
}

// A depot and a job waiting at the station, and a van on shift.
async function scene(tx: Tx, orgId: OrgId, name = "Ravi Test") {
  await createDepot(tx, { orgId });
  const { id: driverId } = await createDriver(tx, { orgId, name });
  await createShift(tx, {
    orgId,
    driverId,
    day: DAY,
    startsAt: at("07:00"),
    endsAt: at("17:00"),
  });
  const waiting = await createJob(tx, { orgId, ...onDay });
  return { driverId, waiting };
}

async function signedIn(tx: Tx) {
  const app = appOn(tx);
  const cookie = await signUp(app, ana);
  const orgId = await orgOf(tx, ana);
  return { app, cookie, orgId, ...(await scene(tx, orgId)) };
}

describe("GET /jobs/{id}/suggested-drivers", () => {
  test("lists the nearest drivers, in whole metres, with the time the job would get", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, orgId, driverId, waiting } = await signedIn(tx);
      const further = await createDriver(tx, { orgId, name: "Further Test" });
      await createShift(tx, {
        orgId,
        driverId: further.id,
        day: DAY,
        startsAt: at("07:00"),
        endsAt: at("17:00"),
      });
      await createJob(tx, {
        orgId,
        ...onDay,
        ...onVan(further.id),
        scheduledStopAt: at("10:00"),
        // Roundhay Park, about 5.5 km from the station.
        location: [-1.4993, 53.836],
      });

      const res = await send(app, "GET", path(waiting.id), { cookie });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Body;
      const metres = body.drivers[1]?.distanceMetres ?? 0;
      expect(Number.isInteger(metres)).toBe(true);
      expect(metres).toBeGreaterThan(5000);
      expect(metres).toBeLessThan(6000);
      expect(body).toEqual({
        drivers: [
          {
            id: driverId,
            name: "Ravi Test",
            distanceMetres: 0,
            // Loaded at 07:45, then 20 minutes.
            scheduledStopAt: at("08:05").toISOString(),
          },
          {
            id: further.id,
            name: "Further Test",
            distanceMetres: metres,
            scheduledStopAt: at("10:20").toISOString(),
          },
        ],
      });
    });
  });

  test("is empty when no driver is available", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, orgId } = await signedIn(tx);
      const tomorrow = await createJob(tx, {
        orgId,
        day: "2099-01-09",
        windowStartsAt: new Date("2099-01-09T09:00:00Z"),
        windowEndsAt: new Date("2099-01-09T12:00:00Z"),
      });
      const res = await send(app, "GET", path(tomorrow.id), { cookie });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ drivers: [] });
    });
  });

  test("409 with the job's status when it is not waiting for a driver", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, orgId, driverId } = await signedIn(tx);
      const onTheVan = await createJob(tx, {
        orgId,
        ...onDay,
        ...onVan(driverId),
        scheduledStopAt: at("10:00"),
      });
      const res = await send(app, "GET", path(onTheVan.id), { cookie });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        status: "refused",
        reason: "invalid_from_status",
        jobStatus: "assigned",
      });
    });
  });

  test("400 naming the field for a bad id, 404 for an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, cookie } = await signedIn(tx);
      const bad = await send(app, "GET", path("nope"), { cookie });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ status: "invalid_request", fields: ["id"] });
      const unknown = await send(app, "GET", path(UNKNOWN_ID), { cookie });
      expect(unknown.status).toBe(404);
      expect(await unknown.json()).toEqual({ status: "not_found" });
    });
  });

  test("401 without a session, before any check of the request", async () => {
    // This request never reaches the database.
    const res = await send(appFor(signedOut, {} as Database), "GET", path("nope"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ status: "unauthenticated" });
  });

  test("carries only the public fields (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const { app, cookie, waiting } = await signedIn(tx);
      const res = await send(app, "GET", path(waiting.id), { cookie });
      const body = (await res.json()) as Body;
      expect(Object.keys(body)).toEqual(["drivers"]);
      expect(body.drivers.map((driver) => Object.keys(driver))).toEqual([
        ["id", "name", "distanceMetres", "scheduledStopAt"],
      ]);
    });
  });
});

describe("tenancy", () => {
  test("another organisation's job is a 404, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const alphas = await scene(tx, await orgOf(tx, ana));
      await scene(tx, await orgOf(tx, ben));
      await expectTenantIsolated(app, {
        path: path(alphas.waiting.id),
        missingPath: path(UNKNOWN_ID),
        owner: alpha,
        other: beta,
      });
    });
  });

  test("another organisation's driver is never suggested, however near", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      const alphaOrg = await orgOf(tx, ana);
      const alphas = await scene(tx, alphaOrg, "Alpha Driver");
      await scene(tx, await orgOf(tx, ben), "Beta Driver");
      // Alpha's van ends far from the job; beta's is at its depot beside it.
      await createJob(tx, {
        orgId: alphaOrg,
        ...onDay,
        ...onVan(alphas.driverId),
        scheduledStopAt: at("10:00"),
        location: [STATION[0], STATION[1] + 0.05],
      });
      const res = await send(app, "GET", path(alphas.waiting.id), { cookie: alpha });
      const body = (await res.json()) as Body;
      expect(body.drivers.map(({ name }) => name)).toEqual(["Alpha Driver"]);
    });
  });
});
