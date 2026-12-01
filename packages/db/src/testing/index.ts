import type { Role } from "@relay/shared/auth";
import { eq, TransactionRollbackError } from "drizzle-orm";
import { createDb, type Database, type Db, type Tx } from "../client.ts";
import { env } from "../env.ts";
import type { OrgId } from "../org-scope.ts";
import { member, organization, user } from "../schema/index.ts";

export type { Tx };

// One connection pool for every test file in a run. Closed by setup.ts.
export const testDb = createDb(env.DATABASE_URL);

// Runs fn inside a transaction that is always rolled back, so a test leaves
// nothing behind. An error thrown by fn still fails the test.
export async function withRollback(fn: (tx: Tx) => Promise<void>, db: Db = testDb.db) {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
}

// A made-up org id for tests that never touch the database.
export const fakeOrgId = (id: string) => id as OrgId;

export interface TestOrg {
  orgId: OrgId;
  adminMemberId: string;
}

// An organisation with one admin, written straight to the tables, for data
// access tests. API tests sign up through the real routes instead.
export async function createTestOrg(db: Database, name: string): Promise<TestOrg> {
  const [org] = await db
    .insert(organization)
    .values({ name, slug: crypto.randomUUID() })
    .returning({ id: organization.id });
  if (org === undefined) throw new Error("organisation not created");
  const adminMemberId = await addTestMember(db, org.id as OrgId, {
    name: `${name} Admin`,
    role: "admin",
  });
  return { orgId: org.id as OrgId, adminMemberId };
}

// A user and their membership in orgId. Returns the member id.
export async function addTestMember(
  db: Database,
  orgId: OrgId,
  { name, role }: { name: string; role: Role },
): Promise<string> {
  const [created] = await db
    .insert(user)
    .values({ name, email: `${crypto.randomUUID()}@example.test` })
    .returning({ id: user.id });
  if (created === undefined) throw new Error("user not created");
  const [row] = await db
    .insert(member)
    .values({ organizationId: orgId, userId: created.id, role })
    .returning({ id: member.id });
  if (row === undefined) throw new Error("member not created");
  return row.id;
}

// Gives the user with this email a new role in their organisation, the way 1.6
// will let an admin. Lets API tests make a dispatcher out of a real sign-up.
export async function setTestRole(db: Database, email: string, role: Role): Promise<void> {
  const [found] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (found === undefined) throw new Error(`no user ${email}`);
  const updated = await db
    .update(member)
    .set({ role })
    .where(eq(member.userId, found.id))
    .returning({ id: member.id });
  if (updated.length !== 1) throw new Error(`${email} has no membership`);
}
