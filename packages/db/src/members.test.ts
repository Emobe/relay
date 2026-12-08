import { describe, expect, test } from "bun:test";
import { MEMBER_ROLE } from "@relay/shared/auth";
import { eq } from "drizzle-orm";
import { deleteUserAndOrganisation, findMember, findMembership, listMembers } from "./members.ts";
import { inOrg } from "./org-scope.ts";
import { job, jobEvent, member, organization, session, user } from "./schema/index.ts";
import {
  createJob,
  createJobEvent,
  createMember,
  createOrg,
  createShift,
  onVan,
  type Tx,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("org-scoped member access", () => {
  test("listMembers returns only the organisation's own members, oldest first", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });
      const second = await createMember(tx, { orgId: alpha.orgId }, { name: "Alpha Second" });

      const alphaMembers = await listMembers(tx, alpha.orgId);
      expect(alphaMembers.map((m) => [m.id, m.name])).toEqual([
        [alpha.memberId, "Alpha Dispatcher"],
        [second.id, "Alpha Second"],
      ]);
      expect((await listMembers(tx, beta.orgId)).map((m) => m.id)).toEqual([beta.memberId]);
    });
  });

  test("findMember finds a member in its own organisation only", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const beta = await createOrg(tx, { name: "Beta" });

      const found = await findMember(tx, alpha.orgId, alpha.memberId);
      expect(found?.name).toBe("Alpha Dispatcher");
      expect(Object.keys(found ?? {}).sort()).toEqual(["email", "id", "joinedAt", "name"]);

      // Another organisation's member is not found, exactly like an unknown id.
      expect(await findMember(tx, beta.orgId, alpha.memberId)).toBeUndefined();
      expect(await findMember(tx, alpha.orgId, UNKNOWN_ID)).toBeUndefined();
    });
  });

  test("findMembership gives the org id the scoped functions take", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const membership = await findMembership(tx, alpha.userId);
      expect(membership?.orgId).toBe(alpha.orgId);
      expect(membership?.organisationName).toBe("Alpha");
    });
  });
});

describe("the one role", () => {
  test("a membership is a dispatcher, and the database refuses any other role", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      const [row] = await tx.select().from(member).where(eq(member.id, alpha.memberId));
      expect(row?.role).toBe(MEMBER_ROLE);

      const refused: unknown = await tx
        .update(member)
        .set({ role: "admin" })
        .where(eq(member.id, alpha.memberId))
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      expect(refused).toBeInstanceOf(Error);
    });
  });
});

describe("deleteUserAndOrganisation", () => {
  const emailOf = async (tx: Tx, userId: string) => {
    const [row] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
    if (row === undefined) throw new Error("no such user");
    return row.email;
  };

  test("removes the user, their sessions, organisation, fleet, jobs and events, and nothing else", async () => {
    await withRollback(async (tx) => {
      const demo = await createOrg(tx, { name: "Demo" });
      const other = await createOrg(tx, { name: "Other" });
      await tx.insert(session).values({
        token: crypto.randomUUID(),
        userId: demo.userId,
        expiresAt: new Date(Date.now() + 60_000),
      });
      // An event the user made as dispatcher, which on its own would stop the
      // user being deleted (job_event_actor_fk).
      const { driverId } = await createShift(tx, { orgId: demo.orgId });
      const assigned = await createJob(tx, { orgId: demo.orgId, ...onVan(driverId) });
      await createJobEvent(tx, {
        orgId: demo.orgId,
        jobId: assigned.id,
        type: "assign",
        actor: "dispatcher",
        actorUserId: demo.userId,
      });
      const otherJob = await createJob(tx, { orgId: other.orgId });
      await createJobEvent(tx, { orgId: other.orgId, jobId: otherJob.id });

      await deleteUserAndOrganisation(tx, await emailOf(tx, demo.userId));

      expect(await tx.select().from(user).where(eq(user.id, demo.userId))).toEqual([]);
      expect(await tx.select().from(session).where(eq(session.userId, demo.userId))).toEqual([]);
      expect(await tx.select().from(organization).where(eq(organization.id, demo.orgId))).toEqual(
        [],
      );
      expect(await tx.select().from(job).where(inOrg(job.orgId, demo.orgId))).toEqual([]);
      expect(await tx.select().from(jobEvent).where(inOrg(jobEvent.orgId, demo.orgId))).toEqual([]);

      expect(await findMembership(tx, other.userId)).toEqual({
        orgId: other.orgId,
        organisationName: "Other",
      });
      expect(await tx.select().from(job).where(inOrg(job.orgId, other.orgId))).toHaveLength(1);
      expect(
        await tx.select().from(jobEvent).where(inOrg(jobEvent.orgId, other.orgId)),
      ).toHaveLength(1);
    });
  });

  test("an unknown email deletes nothing", async () => {
    await withRollback(async (tx) => {
      const alpha = await createOrg(tx, { name: "Alpha" });
      await deleteUserAndOrganisation(tx, `${crypto.randomUUID()}@example.test`);
      expect(await findMembership(tx, alpha.userId)).toEqual({
        orgId: alpha.orgId,
        organisationName: "Alpha",
      });
    });
  });
});
