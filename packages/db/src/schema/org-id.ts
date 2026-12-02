import { uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

// The org_id every business table carries (invariant 2). Deleting an
// organisation deletes its records. Not re-exported from index.ts: it is not a
// table.
export const orgId = () =>
  uuid("org_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });
