import { describe, expect, test } from "bun:test";
import { offsetBy } from "@relay/sim/routes";
import type { Database } from "./client.ts";
import { type DriverSuggestion, suggestDrivers } from "./driver-suggestions.ts";
import { actOnJob } from "./job-actions.ts";
import type { OrgId } from "./org-scope.ts";
import { simClock } from "./schema/index.ts";
import {
  createDepot,
  createDriver,
  createJob,
  createOrg,
  createShift,
  DAY,
  onVan,
  STATION,
  type TestOrg,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);
// Before the factory shift, which runs from 07:00 to 17:00.
const EARLY = at("06:00");
// Every job to be assigned is at the station; stops are so far east of it.
const east = (metres: number) => offsetBy(STATION, metres, 0);

interface Van {
  name?: string;
  // Its stops, each so many metres east of the station.
  stops?: { at: string; metres: number }[];
  starts?: string;
  ends?: string;
}

async function createVan(
  db: Database,
  orgId: OrgId,
  { name = "Test Driver", stops = [], starts = "07:00", ends = "17:00" }: Van = {},
) {
  const { id: driverId } = await createDriver(db, { orgId, name });
  await createShift(db, { orgId, driverId, startsAt: at(starts), endsAt: at(ends) });
  for (const stop of stops) {
    await createJob(db, {
      orgId,
      ...onVan(driverId),
      scheduledStopAt: at(stop.at),
      location: east(stop.metres),
    });
  }
  return driverId;
}

// An org with its depot 5 km from the job waiting for a driver.
async function scene(db: Database): Promise<{ org: TestOrg; orgId: OrgId; jobId: string }> {
  const org = await createOrg(db);
  await createDepot(db, { orgId: org.orgId, location: east(5000) });
  const waiting = await createJob(db, { orgId: org.orgId });
  return { org, orgId: org.orgId, jobId: waiting.id };
}

async function suggested(
  db: Database,
  orgId: OrgId,
  jobId: string,
  now = EARLY,
): Promise<DriverSuggestion[]> {
  const result = await suggestDrivers(db, orgId, jobId, now);
  if (!result.ok) throw new Error(`expected suggestions, got ${result.code}`);
  return result.drivers;
}

const names = (drivers: readonly DriverSuggestion[]) => drivers.map(({ name }) => name);

describe("suggestDrivers", () => {
  test("gives the 3 nearest drivers, nearest first, with the distance and the stop time", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, { name: "Third", stops: [{ at: "10:00", metres: 3000 }] });
      const first = await createVan(tx, orgId, {
        name: "First",
        stops: [{ at: "10:00", metres: 1000 }],
      });
      await createVan(tx, orgId, { name: "Fourth", stops: [{ at: "10:00", metres: 4000 }] });
      await createVan(tx, orgId, { name: "Second", stops: [{ at: "12:00", metres: -2000 }] });

      const drivers = await suggested(tx, orgId, jobId);
      expect(names(drivers)).toEqual(["First", "Second", "Third"]);
      // 20 minutes after each van's one stop.
      expect(drivers[0]).toMatchObject({ id: first, scheduledStopAt: at("10:20") });
      expect(drivers[1]).toMatchObject({ scheduledStopAt: at("12:20") });
      // In metres. offsetBy is flat-earth, so a little off.
      drivers.forEach(({ distanceMetres }, index) => {
        const metres = (index + 1) * 1000;
        expect(Math.abs(distanceMetres - metres)).toBeLessThan(metres * 0.01);
      });
    });
  });

  test("measures from the van's last planned stop, whatever its others are", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, {
        name: "Ends far away",
        stops: [
          { at: "11:00", metres: 3000 },
          { at: "09:00", metres: 100 },
        ],
      });
      await createVan(tx, orgId, { name: "Ends nearer", stops: [{ at: "10:00", metres: 2000 }] });
      expect(names(await suggested(tx, orgId, jobId))).toEqual(["Ends nearer", "Ends far away"]);
    });
  });

  test("measures from the depot for a van with no stops", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, { name: "Empty" });
      await createVan(tx, orgId, { name: "Beyond", stops: [{ at: "10:00", metres: 6000 }] });
      await createVan(tx, orgId, { name: "Nearer", stops: [{ at: "10:00", metres: 4000 }] });
      const drivers = await suggested(tx, orgId, jobId);
      expect(names(drivers)).toEqual(["Nearer", "Empty", "Beyond"]);
      // Loaded at 07:45, then the default gap of 20 minutes.
      expect(drivers[1]?.scheduledStopAt).toEqual(at("08:05"));
    });
  });

  test("equally near drivers go by who could be there sooner", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, { name: "Late", starts: "09:00" });
      await createVan(tx, orgId, { name: "Early", starts: "07:00" });
      await createVan(tx, orgId, { name: "Middle", starts: "08:00" });
      expect(names(await suggested(tx, orgId, jobId))).toEqual(["Early", "Middle", "Late"]);
    });
  });

  test("leaves out drivers with no time left or no shift on the job's day", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, { name: "Free", stops: [{ at: "10:00", metres: 4000 }] });
      // 16:15 plus the default gap leaves no time to drive back by 17:00.
      await createVan(tx, orgId, { name: "Full", stops: [{ at: "16:15", metres: 10 }] });
      await createVan(tx, orgId, { name: "Short", starts: "07:00", ends: "08:00" });
      await createDriver(tx, { orgId, name: "Off" });
      const elsewhen = await createDriver(tx, { orgId, name: "Tomorrow" });
      await createShift(tx, {
        orgId,
        driverId: elsewhen.id,
        day: "2026-12-03",
        startsAt: new Date("2026-12-03T07:00:00Z"),
        endsAt: new Date("2026-12-03T17:00:00Z"),
      });
      expect(names(await suggested(tx, orgId, jobId))).toEqual(["Free"]);
    });
  });

  test("a finished stop counts as the van's last", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      const driverId = await createVan(tx, orgId);
      await createJob(tx, {
        orgId,
        ...onVan(driverId),
        status: "failed",
        failureReason: "refused",
        location: east(700),
      });
      const [only] = await suggested(tx, orgId, jobId);
      expect(Math.round((only?.distanceMetres ?? 0) / 100)).toBe(7);
    });
  });

  test("goes by the org's clock, not the wall's", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId);
      expect(await suggested(tx, orgId, jobId)).toHaveLength(1);

      await tx
        .insert(simClock)
        .values({ orgId, anchorSimAt: at("13:00"), anchorWallAt: EARLY, speed: 1 });
      const [later] = await suggested(tx, orgId, jobId);
      expect(later?.scheduledStopAt).toEqual(at("13:20"));
      // 17:00 on the org's clock: the shift is over.
      expect(await suggested(tx, orgId, jobId, at("10:00"))).toEqual([]);
    });
  });

  test("assigning each suggested driver works, at the time suggested", async () => {
    await withRollback(async (tx) => {
      const { org, orgId, jobId } = await scene(tx);
      await createVan(tx, orgId);
      await createVan(tx, orgId, {
        stops: [
          { at: "09:00", metres: 500 },
          { at: "09:37", metres: 900 },
        ],
      });
      await createVan(tx, orgId, { starts: "08:30", ends: "16:30" });
      const drivers = await suggested(tx, orgId, jobId);
      expect(drivers).toHaveLength(3);

      const act = (action: Parameters<typeof actOnJob>[2]["action"]) =>
        actOnJob(tx, orgId, { jobId, action, userId: org.userId, key: crypto.randomUUID() }, EARLY);
      for (const { id, scheduledStopAt } of drivers) {
        expect(await act({ type: "assign", driverId: id })).toMatchObject({
          ok: true,
          job: { driver: { id }, scheduledStopAt },
        });
        expect(await act({ type: "unassign" })).toMatchObject({ ok: true });
      }
    });
  });

  test("only a job waiting for a driver gets suggestions", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await scene(tx);
      const driverId = await createVan(tx, orgId);
      const assigned = await createJob(tx, { orgId, ...onVan(driverId) });
      const cancelled = await createJob(tx, { orgId, status: "cancelled" });
      for (const { id, status } of [assigned, cancelled]) {
        expect(await suggestDrivers(tx, orgId, id, EARLY)).toEqual({
          ok: false,
          code: "not_assignable",
          jobStatus: status,
        });
      }
      expect(await suggestDrivers(tx, orgId, UNKNOWN_ID, EARLY)).toEqual({
        ok: false,
        code: "not_found",
      });
    });
  });

  test("never reaches another organisation's job, drivers, stops or depot", async () => {
    await withRollback(async (tx) => {
      const { orgId, jobId } = await scene(tx);
      await createVan(tx, orgId, { name: "Ours" });

      // Both right beside our job.
      const { orgId: theirs } = await createOrg(tx, { name: "Beta" });
      await createDepot(tx, { orgId: theirs, location: STATION });
      await createVan(tx, theirs, { name: "Theirs", stops: [{ at: "10:00", metres: 1 }] });

      const drivers = await suggested(tx, orgId, jobId);
      expect(names(drivers)).toEqual(["Ours"]);
      // Our depot, 5 km away.
      expect(Math.round((drivers[0]?.distanceMetres ?? 0) / 1000)).toBe(5);
      expect(await suggestDrivers(tx, theirs, jobId, EARLY)).toEqual({
        ok: false,
        code: "not_found",
      });
    });
  });
});
