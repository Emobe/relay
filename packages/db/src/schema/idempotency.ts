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

// The jobs a batch of new orders made, for a retry of it to answer with. The
// key's own job_id holds one job only. Goes when the key expires, or when a
// reseed deletes the job.
export const idempotencyKeyJob = pgTable(
  "idempotency_key_job",
  {
    orgId: orgId(),
    key: uuid("key").notNull(),
    jobId: uuid("job_id").notNull(),
  },
  (table) => [
    primaryKey({ name: "idempotency_key_job_pk", columns: [table.orgId, table.key, table.jobId] }),
    foreignKey({
      name: "idempotency_key_job_key_fk",
      columns: [table.orgId, table.key],
      foreignColumns: [idempotencyKey.orgId, idempotencyKey.key],
    }).onDelete("cascade"),
    foreignKey({
      name: "idempotency_key_job_job_fk",
      columns: [table.orgId, table.jobId],
      foreignColumns: [job.orgId, job.id],
    }).onDelete("cascade"),
  ],
);
