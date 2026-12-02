import { describe, expect, test } from "bun:test";
import { MEMBER_ROLE } from "@relay/shared/auth";
import { eq } from "drizzle-orm";
import { inOrg } from "../org-scope.ts";
import { member, organization } from "../schema/index.ts";
import {
  createDepot,
  createDriver,
  createJob,
  createJobEvent,
  createMember,
  createOrg,
  createShift,
  createUser,
  createVehicle,
  DAY,
  ENDS_AT,
  onVan,
  STARTS_AT,
  STATION,
  withRollback,
} from "./index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).
// Each factory's defaults pass every constraint, overrides win, and repeated
// calls in one organisation do not collide.

describe("organisation factories", () => {
  test("createOrg makes an organisation with one dispatcher of its own", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx);

      const [org] = await tx.select().from(organization).where(eq(organization.id, alpha.orgId));
      expect(org?.name).toBe("Alpha");
      const members = await tx
        .select()
        .from(member)
        .where(inOrg(member.organizationId, alpha.orgId));
      expect(members.map((m) => [m.id, m.userId, m.role])).toEqual([
        [alpha.memberId, alpha.userId, MEMBER_ROLE],
      ]);
      expect(beta.orgId).not.toBe(alpha.orgId);
    });
  });

  test("createMember makes its own user unless given one", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx);
      const second = await createMember(tx, { orgId: alpha.orgId }, { name: "Second" });
      const third = await createMember(tx, { orgId: alpha.orgId });
      expect(new Set([alpha.userId, second.userId, third.userId]).size).toBe(3);

      const beta = await createOrg(tx);
      const loner = await createUser(tx, { name: "Loner" });
      expect(loner.name).toBe("Loner");
      const joined = await createMember(tx, { orgId: beta.orgId, userId: loner.id });
      expect(joined.userId).toBe(loner.id);
      expect(joined.organizationId).toBe(beta.orgId);
    });
  });
});

describe("fleet factories", () => {
  test("defaults are valid, overrides win, and an org can have many of each", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx);
      expect((await createDepot(tx, { orgId })).location).toEqual(STATION);
      expect((await createDriver(tx, { orgId, name: "Named" })).name).toBe("Named");
      const vans = [await createVehicle(tx, { orgId }), await createVehicle(tx, { orgId })];
      expect(vans[0]?.registration).not.toBe(vans[1]?.registration);
    });
  });

  test("createShift is on DAY and makes its own driver and van unless given them", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx);
      const first = await createShift(tx, { orgId });
      const second = await createShift(tx, { orgId });
      expect([first.day, first.startsAt, first.endsAt]).toEqual([DAY, STARTS_AT, ENDS_AT]);
      expect(second.driverId).not.toBe(first.driverId);
      expect(second.vehicleId).not.toBe(first.vehicleId);

      const driver = await createDriver(tx, { orgId });
      const van = await createVehicle(tx, { orgId });
      const given = await createShift(tx, { orgId, driverId: driver.id, vehicleId: van.id });
      expect([given.driverId, given.vehicleId]).toEqual([driver.id, van.id]);
    });
  });
});

describe("job factories", () => {
  test("createJob makes an unassigned job by default and one on a van with onVan", async () => {
    await withRollback(async (tx) => {
      const { orgId } = await createOrg(tx);
      const waiting = await createJob(tx, { orgId });
      const another = await createJob(tx, { orgId });
      expect([waiting.status, waiting.day, waiting.driverId]).toEqual(["created", DAY, null]);
      expect(another.reference).not.toBe(waiting.reference);

      const { driverId } = await createShift(tx, { orgId });
      const assigned = await createJob(tx, { orgId, ...onVan(driverId) });
      expect([assigned.status, assigned.driverId]).toEqual(["assigned", driverId]);
    });
  });

  test("createJobEvent is the system creating the job unless overridden", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx);
      const { id: jobId } = await createJob(tx, { orgId: alpha.orgId });
      const created = await createJobEvent(tx, { orgId: alpha.orgId, jobId });
      expect([created.type, created.actor, created.actorUserId]).toEqual([
        "create",
        "system",
        null,
      ]);

      const cancelled = await createJobEvent(tx, {
        orgId: alpha.orgId,
        jobId,
        type: "cancel",
        actor: "dispatcher",
        actorUserId: alpha.userId,
      });
      expect([cancelled.type, cancelled.actorUserId]).toEqual(["cancel", alpha.userId]);
    });
  });
});
