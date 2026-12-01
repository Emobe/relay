import { and, eq, type SQL, type SQLWrapper } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

declare const orgIdBrand: unique symbol;

// An organisation id that came from the signed-in user's membership, never
// from a request. Only the membership lookup and the test helpers make one, so
// a raw string from a path, query or body cannot reach org-scoped data access
// (ADR 0003, invariant 2).
export type OrgId = string & { readonly [orgIdBrand]: true };

// The where clause for an org-scoped query: the row's org_id column is orgId,
// and every other condition holds too. Every query on a business table goes
// through it, so a record in another organisation is simply not found.
export function inOrg(
  column: PgColumn,
  orgId: OrgId,
  ...conditions: (SQLWrapper | undefined)[]
): SQL {
  const scope = eq(column, orgId);
  return and(scope, ...conditions) ?? scope;
}
