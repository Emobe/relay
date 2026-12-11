import { foreignKey, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { at } from "./columns.ts";
import { job } from "./jobs.ts";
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
    // The job a create made, for its retry to answer with. Null for a change
    // to a job, whose request names it.
    jobId: uuid("job_id"),
    // Wall time, unlike a job event's.
    createdAt: at("created_at").notNull(),
  },
  (table) => [
    primaryKey({ name: "idempotency_key_pk", columns: [table.orgId, table.key] }),
    // Reseeding deletes the job, and the key with it.
    foreignKey({
      name: "idempotency_key_job_fk",
      columns: [table.orgId, table.jobId],
      foreignColumns: [job.orgId, job.id],
    }).onDelete("cascade"),
  ],
);
