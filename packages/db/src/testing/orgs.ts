import type { Database } from "../client.ts";
import type { OrgId } from "../org-scope.ts";
import { member, organization, user } from "../schema/index.ts";
import { one } from "./one.ts";

// Factories for organisations, users and memberships, written straight to the
// tables for data access tests. API tests sign up through the real routes
// instead. Better Auth's session, account and verification rows are made only
// by those routes, and invitation stays empty, so they have no factory.

type NewUser = typeof user.$inferInsert;
type NewMember = typeof member.$inferInsert;
type NewOrganization = typeof organization.$inferInsert;

export async function createUser(db: Database, overrides: Partial<NewUser> = {}) {
  const rows = await db
    .insert(user)
    .values({
      name: "Test User",
      email: `${crypto.randomUUID()}@example.test`,
      ...overrides,
    })
    .returning();
  return one(rows, "user");
}

type MemberOverrides = Partial<Omit<NewMember, "organizationId">> & { orgId: OrgId };

// A membership in orgId. Makes its own user, from userOverrides, unless
// overrides names one.
export async function createMember(
  db: Database,
  { orgId, ...overrides }: MemberOverrides,
  userOverrides: Partial<NewUser> = {},
) {
  const userId = overrides.userId ?? (await createUser(db, userOverrides)).id;
  const rows = await db
    .insert(member)
    .values({ ...overrides, organizationId: orgId, userId })
    .returning();
  return one(rows, "member");
}

export interface TestOrg {
  orgId: OrgId;
  // The organisation's one dispatcher, named "<organisation name> Dispatcher".
  memberId: string;
  userId: string;
}

export async function createOrg(
  db: Database,
  overrides: Partial<NewOrganization> = {},
): Promise<TestOrg> {
  const org = one(
    await db
      .insert(organization)
      .values({ name: "Test Couriers", slug: crypto.randomUUID(), ...overrides })
      .returning(),
    "organisation",
  );
  const orgId = org.id as OrgId;
  const dispatcher = await createMember(db, { orgId }, { name: `${org.name} Dispatcher` });
  return { orgId, memberId: dispatcher.id, userId: dispatcher.userId };
}
