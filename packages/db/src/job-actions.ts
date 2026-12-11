import { type JobStatus, transition } from "@relay/shared/jobs";
import { nextStopAt } from "@relay/sim/schedule";
import { eq, lt } from "drizzle-orm";
import type { Database } from "./client.ts";
import { findJob, type JobDetail } from "./job-detail.ts";
import { hasDriver } from "./job-list.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { idempotencyKey, job, jobEvent, shift } from "./schema/index.ts";
import { advanceLocked } from "./sim/advance.ts";
import { lockClock } from "./sim/clock.ts";

// A dispatcher's changes to a job (roadmap 5.3): assign, unassign and cancel.
// Each goes through the shared state machine and writes the job and its event
// in one transaction (invariant 4), scoped by the org id from the session
// (ADR 0003, invariant 2).

export type DispatcherAction =
  { type: "assign"; driverId: string } | { type: "unassign" } | { type: "cancel" };

export interface ActionRequest {
  jobId: string;
  action: DispatcherAction;
  // The dispatcher's user id: a member of the organisation.
  userId: string;
  // A uuid the client makes for each change and repeats when it retries it.
  key: string;
}

export const REFUSALS = [
  // The job's status does not allow the action.
  "invalid_from_status",
  // The driver has no shift on the job's day.
  "driver_not_on_shift",
  // The driver's shift has no time left for another stop.
  "no_time_left",
] as const;
export type Refusal = (typeof REFUSALS)[number];

export type ActionResult =
  | { ok: true; job: JobDetail }
  // The organisation has no such job, or no such driver.
  | { ok: false; code: "not_found" }
  // The key was already used, for a different change.
  | { ok: false; code: "key_reused" }
  | { ok: false; code: "refused"; reason: Refusal; jobStatus: JobStatus };

// How long a key is remembered.
const KEY_LIFE_MS = 24 * 60 * 60_000;

const NOT_FOUND = { ok: false, code: "not_found" } as const;

const requestOf = (jobId: string, action: DispatcherAction) =>
  [jobId, action.type, ...(action.type === "assign" ? [action.driverId] : [])].join(":");

// What the key was used for, if it was used in the last day. Older keys of the
// organisation are dropped first, so the table stays small.
async function requestFor(tx: Database, orgId: OrgId, key: string, wallNow: Date) {
  const expired = new Date(wallNow.getTime() - KEY_LIFE_MS);
  await tx
    .delete(idempotencyKey)
    .where(inOrg(idempotencyKey.orgId, orgId, lt(idempotencyKey.createdAt, expired)));
  const [used] = await tx
    .select({ request: idempotencyKey.request })
    .from(idempotencyKey)
    .where(inOrg(idempotencyKey.orgId, orgId, eq(idempotencyKey.key, key)));
  return used?.request;
}

interface Slot {
  driverId: string;
  scheduledStopAt: Date;
}

// The end of the driver's stops on the day, or why there is no room there.
async function slotFor(
  tx: Database,
  orgId: OrgId,
  driverId: string,
  day: string,
  now: Date,
): Promise<Slot | Refusal> {
  const [onShift] = await tx
    .select({ startsAt: shift.startsAt, endsAt: shift.endsAt })
    .from(shift)
    .where(inOrg(shift.orgId, orgId, eq(shift.driverId, driverId), eq(shift.day, day)));
  if (onShift === undefined) return "driver_not_on_shift";

  const stops = await tx
    .select({ at: job.scheduledStopAt })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.driverId, driverId), eq(job.day, day)));
  const planned = stops.flatMap((stop) => (stop.at === null ? [] : [stop.at]));
  const scheduledStopAt = nextStopAt(onShift, planned, now);
  return scheduledStopAt === undefined ? "no_time_left" : { driverId, scheduledStopAt };
}

async function detail(tx: Database, orgId: OrgId, jobId: string): Promise<ActionResult> {
  const found = await findJob(tx, orgId, jobId);
  return found === undefined ? NOT_FOUND : { ok: true, job: found };
}

// Takes the action, or says why not. The transaction holds the org's clock row
// throughout, as advancing and reseeding do, so nothing else changes the org's
// jobs meanwhile, and two requests with one key take turns. A refusal changes
// nothing and does not use up the key.
export function actOnJob(
  db: Database,
  orgId: OrgId,
  { jobId, action, userId, key }: ActionRequest,
  wallNow?: Date,
): Promise<ActionResult> {
  return db.transaction(async (tx): Promise<ActionResult> => {
    const clock = await lockClock(tx, orgId, wallNow ?? new Date());
    // Read after any wait for the lock, so events are in the order they happened.
    const now = wallNow ?? new Date();

    const request = requestOf(jobId, action);
    const earlier = await requestFor(tx, orgId, key, now);
    if (earlier === request) return detail(tx, orgId, jobId);
    if (earlier !== undefined) return { ok: false, code: "key_reused" };

    // A job whose van has already left must not be taken off it, so the
    // simulation catches up first.
    const { simulatedAt } = await advanceLocked(tx, orgId, clock, now);

    const [row] = await tx
      .select({ status: job.status, day: job.day })
      .from(job)
      .where(inOrg(job.orgId, orgId, eq(job.id, jobId)));
    if (row === undefined) return NOT_FOUND;
    if (action.type === "assign" && !(await hasDriver(tx, orgId, action.driverId))) {
      return NOT_FOUND;
    }

    const refused = (reason: Refusal): ActionResult => ({
      ok: false,
      code: "refused",
      reason,
      jobStatus: row.status,
    });
    const move = transition(row.status, { type: action.type }, "dispatcher");
    // These are all a dispatcher's actions, so only the status can refuse one.
    if (!move.ok) return refused("invalid_from_status");

    const slot =
      action.type === "assign"
        ? await slotFor(tx, orgId, action.driverId, row.day, simulatedAt)
        : { driverId: null, scheduledStopAt: null };
    if (typeof slot === "string") return refused(slot);

    const updated = await tx
      .update(job)
      .set({ status: move.status, ...slot })
      .where(inOrg(job.orgId, orgId, eq(job.id, jobId), eq(job.status, row.status)))
      .returning({ id: job.id });
    if (updated.length === 0) throw new Error("the job changed while its org's clock was locked");
    await tx.insert(jobEvent).values({
      orgId,
      jobId,
      type: action.type,
      actor: "dispatcher",
      actorUserId: userId,
      occurredAt: simulatedAt,
    });
    await tx.insert(idempotencyKey).values({ orgId, key, request, createdAt: now });
    return detail(tx, orgId, jobId);
  });
}
