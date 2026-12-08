import { asc, eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { member, organization, user } from "./schema/index.ts";

export interface Membership {
  orgId: OrgId;
  organisationName: string;
}

// A member of an organisation as the API shows it: no user or org id.
export interface Member {
  id: string;
  name: string;
  email: string;
  joinedAt: Date;
}

// The one organisation a user belongs to (member.user_id is unique), or
// undefined when they have none. The only place an OrgId is made outside tests.
export async function findMembership(
  db: Database,
  userId: string,
): Promise<Membership | undefined> {
  const rows = await db
    .select({
      orgId: member.organizationId,
      organisationName: organization.name,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId));
  const row = rows[0];
  return row === undefined ? undefined : { ...row, orgId: row.orgId as OrgId };
}

const memberFields = {
  id: member.id,
  name: user.name,
  email: user.email,
  joinedAt: member.createdAt,
};

// Every member of the organisation, oldest first.
export function listMembers(db: Database, orgId: OrgId): Promise<Member[]> {
  return db
    .select(memberFields)
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(inOrg(member.organizationId, orgId))
    .orderBy(asc(member.createdAt), asc(user.name), asc(member.id));
}

// One member of the organisation, or undefined when no such member exists in
// it, including when the id belongs to another organisation.
export async function findMember(
  db: Database,
  orgId: OrgId,
  memberId: string,
): Promise<Member | undefined> {
  const rows = await db
    .select(memberFields)
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(inOrg(member.organizationId, orgId, eq(member.id, memberId)));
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

// Deletes the user with this email and the organisation they belong to, in
// one transaction: the organisation first, which removes its members, fleet,
// jobs and job events (all cascade), so no event still names the user; then
// the user with their sessions and accounts. The nightly reset uses it when
// the demo account's password no longer matches the secret (ADR 0004). An
// unknown email deletes nothing.
export async function deleteUserAndOrganisation(db: Database, email: string): Promise<void> {
  await db.transaction(async (tx) => {
    const users = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    const found = users[0];
    if (found === undefined) return;
    const membership = await findMembership(tx, found.id);
    if (membership !== undefined) {
      await tx.delete(organization).where(eq(organization.id, membership.orgId));
    }
    await tx.delete(user).where(eq(user.id, found.id));
  });
}
