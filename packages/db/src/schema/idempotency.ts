import { pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { at } from "./columns.ts";
import { orgId } from "./org-id.ts";

// The Idempotency-Key of each change a client has made, written in the change's
// own transaction, so a retry of a request whose answer was lost changes
// nothing. Kept for a day.
export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    orgId: orgId(),
    key: uuid("key").notNull(),
    // What was asked, to refuse a key used again for something else.
    request: text("request").notNull(),
    // Wall time, unlike a job event's.
    createdAt: at("created_at").notNull(),
  },
  (table) => [primaryKey({ name: "idempotency_key_pk", columns: [table.orgId, table.key] })],
);
