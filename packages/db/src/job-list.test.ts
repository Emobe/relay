import { describe, expect, test } from "bun:test";
import { type JobKey, type JobSummary, listJobs, TODAY } from "./job-list.ts";
import type { OrgId } from "./org-scope.ts";
import { simClock } from "./schema/index.ts";
import {
  createDriver,
  createJob,
  createOrg,
  createShift,
  DAY,
  onVan,
  type Tx,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const PAGE = { limit: 50 };

// A Standard AM job on another day: 09:00 to 12:00 UTC, which is GMT in December.
const onDay = (day: string) => ({
  day,
  windowStartsAt: new Date(`${day}T09:00:00Z`),
  windowEndsAt: new Date(`${day}T12:00:00Z`),
});

// Alpha's jobs, one of each kind the filters pick between, on three days.
async function alphaJobs(tx: Tx, orgId: OrgId) {
  const ada = await createDriver(tx, { orgId, name: "Ada Driver" });
  const bo = await createDriver(tx, { orgId, name: "Bo Driver" });
  await createShift(tx, { orgId, driverId: ada.id });
  await createShift(tx, { orgId, driverId: bo.id });

  const waiting = await createJob(tx, {
    orgId,
    reference: "NL-20261202-0001",
    customerName: "Harriet Moss",
    postcode: "LS6 2AA",
  });
  const assigned = await createJob(tx, {
    orgId,
    reference: "NL-20261202-0002",
    customerName: "Owen Price",
    postcode: "LS7 4BB",
    ...onVan(ada.id),
  });
  const failed = await createJob(tx, {
    orgId,
    reference: "NL-20261202-0003",
    customerName: "Priya Shah",
    postcode: "LS8 1CC",
    service: "same_day",
    windowStartsAt: new Date(`${DAY}T13:00:00Z`),
    windowEndsAt: new Date(`${DAY}T15:00:00Z`),
    status: "failed",
    failureReason: "no_one_home",
    driverId: bo.id,
    scheduledStopAt: new Date(`${DAY}T14:00:00Z`),
  });
  const yesterday = await createJob(tx, {
    orgId,
    reference: "NL-20261201-0001",
    customerName: "100% Fresh Ltd",
    postcode: "LS1 5DD",
    ...onDay("2026-12-01"),
  });
  const tomorrow = await createJob(tx, {
    orgId,
    reference: "NL-20261203-0001",
    customerName: "Owen Price",
    postcode: "LS6 3EE",
    ...onDay("2026-12-03"),
  });
  return { ada, bo, waiting, assigned, failed, yesterday, tomorrow };
}

async function list(tx: Tx, orgId: OrgId, filters = {}, wallNow?: Date) {
  const result = await listJobs(tx, orgId, filters, PAGE, wallNow);
  if (!result.found) throw new Error("expected a list");
  return result.jobs;
}

const references = (jobs: JobSummary[]) => jobs.map((row) => row.reference);

describe("listJobs", () => {
  test("lists the newest day first, then by window, with each job's driver", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx, { name: "Alpha" });
      const { ada, bo, assigned, waiting } = await alphaJobs(tx, orgId);
      const jobs = await list(tx, orgId);

      // Two jobs share 09:00 on DAY, so the id decides between them.
      const sameWindow = [waiting, assigned].sort((a, b) => a.id.localeCompare(b.id));
      expect(references(jobs)).toEqual([
        "NL-20261203-0001",
        ...sameWindow.map((row) => row.reference),
        "NL-20261202-0003",
        "NL-20261201-0001",
      ]);
      const byReference = new Map(jobs.map((row) => [row.reference, row]));
      expect(byReference.get("NL-20261202-0001")?.driver).toBeNull();
      expect(byReference.get("NL-20261202-0002")?.driver).toEqual({ id: ada.id, name: ada.name });
      expect(byReference.get("NL-20261202-0003")).toEqual({
        id: expect.any(String) as string,
        reference: "NL-20261202-0003",
        customerName: "Priya Shah",
        address: "2 Test Road, Leeds",
        postcode: "LS8 1CC",
        service: "same_day",
        day: DAY,
        windowStartsAt: new Date(`${DAY}T13:00:00Z`),
        windowEndsAt: new Date(`${DAY}T15:00:00Z`),
        status: "failed",
        failureReason: "no_one_home",
        scheduledStopAt: new Date(`${DAY}T14:00:00Z`),
        driver: { id: bo.id, name: bo.name },
      });
    });
  });

  test("filters by status, driver, day and search text, alone and together", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx, { name: "Alpha" });
      const { ada, bo } = await alphaJobs(tx, orgId);

      expect(references(await list(tx, orgId, { statuses: ["created"] }))).toEqual([
        "NL-20261203-0001",
        "NL-20261202-0001",
        "NL-20261201-0001",
      ]);
      expect(references(await list(tx, orgId, { statuses: ["assigned", "failed"] }))).toEqual([
        "NL-20261202-0002",
        "NL-20261202-0003",
      ]);
      expect(references(await list(tx, orgId, { driverId: bo.id }))).toEqual(["NL-20261202-0003"]);
      expect(references(await list(tx, orgId, { day: "2026-12-01" }))).toEqual([
        "NL-20261201-0001",
      ]);
      expect(await list(tx, orgId, { day: "2026-11-30" })).toEqual([]);

      // Reference, postcode and customer name, anywhere in the text, any case.
      expect(references(await list(tx, orgId, { search: "1202-000" }))).toHaveLength(3);
      expect(references(await list(tx, orgId, { search: "ls6" }))).toEqual([
        "NL-20261203-0001",
        "NL-20261202-0001",
      ]);
      expect(references(await list(tx, orgId, { search: "PRICE" }))).toEqual([
        "NL-20261203-0001",
        "NL-20261202-0002",
      ]);

      expect(
        references(await list(tx, orgId, { search: "price", day: DAY, driverId: ada.id })),
      ).toEqual(["NL-20261202-0002"]);
      expect(await list(tx, orgId, { search: "price", statuses: ["failed"] })).toEqual([]);
    });
  });

  test("search treats %, _ and \\ as plain characters", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx, { name: "Alpha" });
      await alphaJobs(tx, orgId);
      expect(references(await list(tx, orgId, { search: "100%" }))).toEqual(["NL-20261201-0001"]);
      expect(await list(tx, orgId, { search: "%" })).toHaveLength(1);
      expect(await list(tx, orgId, { search: "_" })).toEqual([]);
      expect(await list(tx, orgId, { search: "\\" })).toEqual([]);
    });
  });

  test("today is the org's simulated day in Leeds, the wall clock's when it has no clock", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx, { name: "Alpha" });
      await alphaJobs(tx, orgId);
      // A clock run ahead: on the wall it is 1 December, simulated it is 3 December.
      const wallNow = new Date("2026-12-01T10:00:00Z");
      await tx.insert(simClock).values({
        orgId,
        anchorSimAt: new Date("2026-12-03T10:00:00Z"),
        anchorWallAt: wallNow,
      });
      expect(references(await list(tx, orgId, { day: TODAY }, wallNow))).toEqual([
        "NL-20261203-0001",
      ]);

      // No clock: 23:30 UTC on 1 July is already 2 July in Leeds (BST).
      const other = await createOrg(tx, { name: "Beta" });
      await createJob(tx, {
        orgId: other.orgId,
        reference: "NL-20260702-0001",
        day: "2026-07-02",
        windowStartsAt: new Date("2026-07-02T08:00:00Z"),
        windowEndsAt: new Date("2026-07-02T11:00:00Z"),
      });
      const summer = new Date("2026-07-01T23:30:00Z");
      expect(references(await list(tx, other.orgId, { day: TODAY }, summer))).toEqual([
        "NL-20260702-0001",
      ]);
    });
  });

  test("pages through every job once, across days, in the list's order", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx, { name: "Alpha" });
      await alphaJobs(tx, orgId);
      const all = await list(tx, orgId);

      const pages: string[][] = [];
      let after: JobKey | undefined;
      for (;;) {
        const result = await listJobs(tx, orgId, {}, { after, limit: 2 });
        if (!result.found) throw new Error("expected a list");
        pages.push(references(result.jobs));
        if (result.next === undefined) break;
        after = result.next;
      }
      expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
      expect(pages.flat()).toEqual(references(all));

      // A page that ends exactly on the last job says there is no next one.
      const exact = await listJobs(tx, orgId, {}, { limit: all.length });
      expect(exact.found && exact.next).toBeUndefined();
    });
  });

  test("a driver filter for an unknown driver or another org's driver finds nothing", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });
      const { ada } = await alphaJobs(tx, alpha.orgId);

      expect(await listJobs(tx, beta.orgId, { driverId: ada.id }, PAGE)).toEqual({
        found: false,
      });
      expect(await listJobs(tx, alpha.orgId, { driverId: UNKNOWN_ID }, PAGE)).toEqual({
        found: false,
      });
      // A driver of the org with no jobs is found, with an empty list.
      const idle = await createDriver(tx, { orgId: alpha.orgId });
      expect(await list(tx, alpha.orgId, { driverId: idle.id })).toEqual([]);
    });
  });

  test("never lists another organisation's jobs", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });
      await alphaJobs(tx, alpha.orgId);
      const betaJob = await createJob(tx, { orgId: beta.orgId, customerName: "Owen Price" });

      expect(await list(tx, beta.orgId)).toEqual([
        expect.objectContaining({ id: betaJob.id }) as JobSummary,
      ]);
      expect(references(await list(tx, beta.orgId, { search: "price" }))).toEqual([
        betaJob.reference,
      ]);
      expect(references(await list(tx, alpha.orgId))).not.toContain(betaJob.reference);

      // Alpha's place in its own list shows Beta only Beta's jobs.
      const first = await listJobs(tx, alpha.orgId, {}, { limit: 1 });
      if (!first.found || first.next === undefined) throw new Error("expected a next page");
      const fromAlpha = await listJobs(tx, beta.orgId, {}, { after: first.next, limit: 50 });
      expect(fromAlpha.found && fromAlpha.jobs.map((row) => row.id)).toEqual(
        // Beta's one job is on DAY, after Alpha's first (3 December), so it follows.
        [betaJob.id],
      );
    });
  });
});
