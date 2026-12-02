import { describe, expect, test } from "bun:test";
import { MEMBER_ROLE } from "@relay/shared/auth";
import { eq } from "drizzle-orm";
import { findMember, findMembership, listMembers } from "./members.ts";
import { member } from "./schema/index.ts";
import { addTestMember, createTestOrg, withRollback } from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("org-scoped member access", () => {
  test("listMembers returns only the organisation's own members, oldest first", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const second = await addTestMember(tx, alpha.orgId, "Alpha Second");

      const alphaMembers = await listMembers(tx, alpha.orgId);
      expect(alphaMembers.map((m) => [m.id, m.name])).toEqual([
        [alpha.memberId, "Alpha Dispatcher"],
        [second, "Alpha Second"],
      ]);
      expect((await listMembers(tx, beta.orgId)).map((m) => m.id)).toEqual([beta.memberId]);
    });
  });

  test("findMember finds a member in its own organisation only", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");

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
      const alpha = await createTestOrg(tx, "Alpha");
      const [row] = await tx.select().from(member).where(eq(member.id, alpha.memberId));
      const membership = await findMembership(tx, row?.userId ?? UNKNOWN_ID);
      expect(membership?.orgId).toBe(alpha.orgId);
      expect(membership?.organisationName).toBe("Alpha");
    });
  });
});

describe("the one role", () => {
  test("a membership is a dispatcher, and the database refuses any other role", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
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
