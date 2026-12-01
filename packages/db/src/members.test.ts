import { describe, expect, test } from "bun:test";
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
      const dispatcher = await addTestMember(tx, alpha.orgId, {
        name: "Alpha Dispatcher",
        role: "dispatcher",
      });

      const alphaMembers = await listMembers(tx, alpha.orgId);
      expect(alphaMembers.map((m) => [m.id, m.name, m.role])).toEqual([
        [alpha.adminMemberId, "Alpha Admin", "admin"],
        [dispatcher, "Alpha Dispatcher", "dispatcher"],
      ]);
      expect((await listMembers(tx, beta.orgId)).map((m) => m.id)).toEqual([beta.adminMemberId]);
    });
  });

  test("findMember finds a member in its own organisation only", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");

      const found = await findMember(tx, alpha.orgId, alpha.adminMemberId);
      expect(found?.name).toBe("Alpha Admin");
      expect(Object.keys(found ?? {}).sort()).toEqual(["email", "id", "joinedAt", "name", "role"]);

      // Another organisation's member is not found, exactly like an unknown id.
      expect(await findMember(tx, beta.orgId, alpha.adminMemberId)).toBeUndefined();
      expect(await findMember(tx, alpha.orgId, UNKNOWN_ID)).toBeUndefined();
    });
  });

  test("findMembership gives the org id the scoped functions take", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const [row] = await tx.select().from(member).where(eq(member.id, alpha.adminMemberId));
      const membership = await findMembership(tx, row?.userId ?? UNKNOWN_ID);
      expect(membership?.orgId).toBe(alpha.orgId);
      expect(membership?.organisationName).toBe("Alpha");
    });
  });
});
