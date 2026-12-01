import { eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import { member, organization, user } from "./schema/index.ts";

export interface Membership {
  orgId: string;
  role: string;
  organisationName: string;
}

// The one organisation a user belongs to (member.user_id is unique), or
// undefined when they have none.
export async function findMembership(
  db: Database,
  userId: string,
): Promise<Membership | undefined> {
  const rows = await db
    .select({
      orgId: member.organizationId,
      role: member.role,
      organisationName: organization.name,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId));
  return rows[0];
}

// Undoes a sign-up whose organisation could not be finished: removes the user
// with their sessions, accounts and membership (all cascade), and the
// organisation if its row was written before the failure.
export async function undoSignUp(
  db: Database,
  { userId, orgSlug }: { userId: string; orgSlug: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(organization).where(eq(organization.slug, orgSlug));
    await tx.delete(user).where(eq(user.id, userId));
  });
}
