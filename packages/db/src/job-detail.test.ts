import { describe, expect, test } from "bun:test";
import { findJob } from "./job-detail.ts";
import type { OrgId } from "./org-scope.ts";
import {
  createJob,
  createJobEvent,
  createMember,
  createOrg,
  createShift,
  DAY,
  onVan,
  type Tx,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);

async function found(tx: Tx, orgId: OrgId, jobId: string) {
  const result = await findJob(tx, orgId, jobId);
  if (result === undefined) throw new Error("expected a job");
  return result;
}

describe("findJob", () => {
  test("finds a failed job with its driver, reason and who did what", async () => {
    await withRollback(async (tx) => {
      const { orgId, userId } = await createOrg(tx, { name: "Alpha" });
      const second = await createMember(tx, { orgId }, { name: "Second Dispatcher" });
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, {
        orgId,
        ...onVan(driverId),
        status: "failed",
        failureReason: "refused",
      });
      const event = { orgId, jobId: row.id };
      // Written newest first: the order comes from when each happened.
      await createJobEvent(tx, {
        ...event,
        type: "fail",
        failureReason: "refused",
        occurredAt: at("10:05"),
      });
      await createJobEvent(tx, {
        ...event,
        type: "unassign",
        actor: "dispatcher",
        actorUserId: second.userId,
        occurredAt: at("06:30"),
      });
      await createJobEvent(tx, {
        ...event,
        type: "assign",
        actor: "dispatcher",
        actorUserId: userId,
        occurredAt: at("06:00"),
      });
      await createJobEvent(tx, { ...event, occurredAt: at("05:00") });

      const job = await found(tx, orgId, row.id);
      expect(job.reference).toBe(row.reference);
      expect(job.driver).toEqual({ id: driverId, name: "Test Driver" });
      expect(job.failureReason).toBe("refused");
      expect(job.proofOfDelivery).toBeNull();
      expect(job.events).toEqual([
        {
          type: "create",
          occurredAt: at("05:00"),
          actor: "system",
          dispatcherName: null,
          failureReason: null,
        },
        {
          type: "assign",
          occurredAt: at("06:00"),
          actor: "dispatcher",
          dispatcherName: "Alpha Dispatcher",
          failureReason: null,
        },
        {
          type: "unassign",
          occurredAt: at("06:30"),
          actor: "dispatcher",
          dispatcherName: "Second Dispatcher",
          failureReason: null,
        },
        {
          type: "fail",
          occurredAt: at("10:05"),
          actor: "system",
          dispatcherName: null,
          failureReason: "refused",
        },
      ]);
    });
  });

  test("orders events at the same time by when they were written, then by a job's life", async () => {
    await withRollback(async (tx) => {
      const { orgId, userId } = await createOrg(tx);
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, { orgId, ...onVan(driverId), status: "in_transit" });
      const same = { orgId, jobId: row.id, occurredAt: at("08:00") };
      const dispatcher = { actor: "dispatcher" as const, actorUserId: userId };
      const first = at("09:00");
      const later = at("09:01");
      await createJobEvent(tx, { ...same, type: "start_delivery", createdAt: later });
      await createJobEvent(tx, { ...same, type: "pick_up", createdAt: later });
      await createJobEvent(tx, { ...same, ...dispatcher, type: "unassign", createdAt: first });
      await createJobEvent(tx, { ...same, ...dispatcher, type: "assign", createdAt: later });
      await createJobEvent(tx, { ...same, type: "create", createdAt: first });

      const job = await found(tx, orgId, row.id);
      expect(job.events.map((event) => event.type)).toEqual([
        "create",
        "unassign",
        "assign",
        "pick_up",
        "start_delivery",
      ]);
    });
  });

  test("finds a cancelled job with no driver, and one with no events", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx);
      const row = await createJob(tx, { orgId, status: "cancelled" });
      const job = await found(tx, orgId, row.id);
      expect(job.status).toBe("cancelled");
      expect(job.driver).toBeNull();
      expect(job.proofOfDelivery).toBeNull();
      expect(job.events).toEqual([]);
    });
  });

  test("shows only this job's events and proof", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx);
      const { driverId } = await createShift(tx, { orgId });
      const row = await createJob(tx, {
        orgId,
        ...onVan(driverId),
        status: "delivered",
        podRecipientName: "Rosa Lumb",
        podSignature: "M10 17 L46 38",
      });
      const other = await createJob(tx, { orgId });
      await createJobEvent(tx, { orgId, jobId: row.id });
      await createJobEvent(tx, { orgId, jobId: other.id });

      const job = await found(tx, orgId, row.id);
      expect(job.events).toHaveLength(1);
      expect(job.proofOfDelivery).toEqual({
        recipientName: "Rosa Lumb",
        signature: "M10 17 L46 38",
      });
      expect((await found(tx, orgId, other.id)).proofOfDelivery).toBeNull();
    });
  });

  test("finds nothing for another organisation's job or an unknown id", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx);
      const beta = await createOrg(tx);
      const row = await createJob(tx, { orgId: alpha.orgId });
      expect(await findJob(tx, beta.orgId, row.id)).toBeUndefined();
      expect(await findJob(tx, alpha.orgId, UNKNOWN_ID)).toBeUndefined();
    });
  });
});
