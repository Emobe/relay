import {
  ACTORS,
  FAILURE_REASONS,
  JOB_EVENT_TYPES,
  JOB_SERVICES,
  JOB_STATUSES,
  SAME_DAY_WINDOW_MINUTES,
  STANDARD_WINDOW_MAX_MINUTES,
} from "@relay/shared/jobs";
import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { member } from "./auth.ts";
import { at, createdAt, id, oneOf, point, updatedAt } from "./columns.ts";
import { shift } from "./fleet.ts";
import { orgId } from "./org-id.ts";

// Jobs and their history. The job row is the current state; job events are the
// history, append-only (PRODUCT.md, Domain rules). Status values come from the
// shared state machine, which every status change goes through (invariant 4).

// The statuses in which a job is on a van: it has a driver and a stop time.
const ON_A_VAN = JOB_STATUSES.filter((status) => status !== "created" && status !== "cancelled");

// 16 random bytes in base64url: 22 characters, 128 bits, so a tracking link
// cannot be guessed.
export const TRACKING_TOKEN_PATTERN = "^[A-Za-z0-9_-]{22}$";
const newTrackingToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

const minutes = (value: number) => sql.raw(`interval '${String(value)} minutes'`);

export const job = pgTable(
  "job",
  {
    id: id(),
    orgId: orgId(),
    reference: text("reference").notNull(),
    customerName: text("customer_name").notNull(),
    address: text("address").notNull(),
    postcode: text("postcode").notNull(),
    location: point("location").notNull(),
    service: text("service", { enum: JOB_SERVICES }).notNull(),
    // The date in Leeds on which the window starts, as with a shift's day.
    day: date("day").notNull(),
    windowStartsAt: at("window_starts_at").notNull(),
    windowEndsAt: at("window_ends_at").notNull(),
    status: text("status", { enum: JOB_STATUSES }).default("created").notNull(),
    failureReason: text("failure_reason", { enum: FAILURE_REASONS }),
    driverId: uuid("driver_id"),
    scheduledStopAt: at("scheduled_stop_at"),
    trackingToken: text("tracking_token").notNull().unique().$defaultFn(newTrackingToken),
    // Proof of delivery: a fake recipient name and a placeholder signature.
    podRecipientName: text("pod_recipient_name"),
    podSignature: text("pod_signature"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("job_org_id_id_unique").on(table.orgId, table.id),
    unique("job_org_id_reference_unique").on(table.orgId, table.reference),
    // A job on a van belongs to its driver's shift on the job's day, in the
    // same organisation. A job with no driver is not checked.
    foreignKey({
      name: "job_shift_fk",
      columns: [table.orgId, table.driverId, table.day],
      foreignColumns: [shift.orgId, shift.driverId, shift.day],
    }),
    index("job_org_id_day_status_idx").on(table.orgId, table.day, table.status),
    index("job_org_id_driver_id_scheduled_stop_at_idx").on(
      table.orgId,
      table.driverId,
      table.scheduledStopAt,
    ),
    // The simulation's catch-up: jobs on a van whose stop time has passed.
    index("job_due_idx")
      .on(table.scheduledStopAt)
      .where(oneOf(table.status, ["assigned", "picked_up", "in_transit"])),
    check("job_service_check", oneOf(table.service, JOB_SERVICES)),
    check("job_status_check", oneOf(table.status, JOB_STATUSES)),
    check("job_failure_reason_check", oneOf(table.failureReason, FAILURE_REASONS)),
    check(
      "job_failed_has_reason_check",
      sql`(${table.status} = 'failed') = (${table.failureReason} is not null)`,
    ),
    check(
      "job_on_a_van_check",
      sql`(${table.driverId} is not null) = (${oneOf(table.status, ON_A_VAN)})
        and (${table.scheduledStopAt} is not null) = (${oneOf(table.status, ON_A_VAN)})`,
    ),
    check(
      "job_proof_of_delivery_check",
      sql`(${table.podRecipientName} is not null) = (${table.status} = 'delivered')
        and (${table.podSignature} is not null) = (${table.status} = 'delivered')`,
    ),
    check(
      "job_window_check",
      sql`case ${table.service}
        when 'same_day' then ${table.windowEndsAt} - ${table.windowStartsAt}
          = ${minutes(SAME_DAY_WINDOW_MINUTES)}
        else ${table.windowEndsAt} - ${table.windowStartsAt}
          > ${minutes(SAME_DAY_WINDOW_MINUTES)}
          and ${table.windowEndsAt} - ${table.windowStartsAt}
          <= ${minutes(STANDARD_WINDOW_MAX_MINUTES)}
      end`,
    ),
    check(
      "job_day_check",
      sql`${table.day} = (${table.windowStartsAt} at time zone 'Europe/London')::date`,
    ),
    check(
      "job_tracking_token_check",
      sql`${table.trackingToken} ~ ${sql.raw(`'${TRACKING_TOKEN_PATTERN}'`)}`,
    ),
  ],
);

// One row per change to a job: its creation, then each action. A trigger in
// migration 0005 refuses updates, and deletes other than a cascade from the
// job or its organisation.
export const jobEvent = pgTable(
  "job_event",
  {
    id: id(),
    orgId: orgId(),
    jobId: uuid("job_id").notNull(),
    type: text("type", { enum: JOB_EVENT_TYPES }).notNull(),
    failureReason: text("failure_reason", { enum: FAILURE_REASONS }),
    actor: text("actor", { enum: ACTORS }).notNull(),
    // The dispatcher's user id; null when the actor is the system.
    actorUserId: uuid("actor_user_id"),
    // When it happened. No default: the simulation passes the simulated time,
    // so a catch-up writes the same events as the worker would have.
    occurredAt: at("occurred_at").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "job_event_job_fk",
      columns: [table.orgId, table.jobId],
      foreignColumns: [job.orgId, job.id],
    }).onDelete("cascade"),
    // A dispatcher is a member of the event's organisation. Deleting a user who
    // has made changes is refused, so the history stays whole.
    foreignKey({
      name: "job_event_actor_fk",
      columns: [table.orgId, table.actorUserId],
      foreignColumns: [member.organizationId, member.userId],
    }),
    index("job_event_org_id_job_id_occurred_at_idx").on(table.orgId, table.jobId, table.occurredAt),
    check("job_event_type_check", oneOf(table.type, JOB_EVENT_TYPES)),
    check("job_event_actor_check", oneOf(table.actor, ACTORS)),
    check("job_event_failure_reason_check", oneOf(table.failureReason, FAILURE_REASONS)),
    check(
      "job_event_fail_has_reason_check",
      sql`(${table.type} = 'fail') = (${table.failureReason} is not null)`,
    ),
    check(
      "job_event_dispatcher_has_user_check",
      sql`(${table.actor} = 'dispatcher') = (${table.actorUserId} is not null)`,
    ),
  ],
);
