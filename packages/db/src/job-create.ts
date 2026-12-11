import { type JobService, WINDOW_MINUTES } from "@relay/shared/jobs";
import { simulatedAt } from "@relay/sim/clock";
import { pointFor } from "@relay/sim/fake";
import { eq, sql } from "drizzle-orm";
import type { Database } from "./client.ts";
import { keyUse, rememberKey } from "./idempotency.ts";
import { findJob, type JobDetail } from "./job-detail.ts";
import { MAX_JOBS_PER_DAY, referenceOf, referencePrefix } from "./job-reference.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { job, jobEvent } from "./schema/index.ts";
import { addDays, leedsDay, minutesAfter } from "./seed/leeds-time.ts";
import { lockClock } from "./sim/clock.ts";

// A dispatcher creating one job (roadmap 5.4), unassigned. The job and its
// create event are written in one transaction (invariant 4), scoped by the org
// id from the session (ADR 0003, invariant 2).

export interface NewJob {
  service: JobService;
  // The window's length is the service's.
  windowStartsAt: Date;
  customerName: string;
  address: string;
  // As parsePostcode in @relay/sim/fake writes it.
  postcode: string;
}

export interface CreateRequest {
  job: NewJob;
  // The dispatcher's user id: a member of the organisation.
  userId: string;
  // A uuid the client makes for each job and repeats when it retries it.
  key: string;
}

export const CREATE_REFUSALS = [
  // The window started too long ago, or before today.
  "window_passed",
  // The window starts after tomorrow, the last day with shifts.
  "too_far_ahead",
  // Every reference of the window's day is taken.
  "day_full",
] as const;
export type CreateRefusal = (typeof CREATE_REFUSALS)[number];

export type CreateResult =
  | { ok: true; job: JobDetail }
  // The key was already used, for something else.
  | { ok: false; code: "key_reused" }
  | { ok: false; code: "refused"; reason: CreateRefusal };

// A window may have started this long ago, so one chosen as "now" still
// stands once the form is filled in.
const GRACE_MINUTES = 15;

const requestOf = ({ service, windowStartsAt, customerName, address, postcode }: NewJob) =>
  `create:${JSON.stringify([service, windowStartsAt.toISOString(), customerName, address, postcode])}`;

// Why the window cannot be chosen, at the org's simulated now.
function windowRefusal(startsAt: Date, now: Date): CreateRefusal | undefined {
  const day = leedsDay(startsAt);
  const today = leedsDay(now);
  if (startsAt < minutesAfter(now, -GRACE_MINUTES) || day < today) return "window_passed";
  return day > addDays(today, 1) ? "too_far_ahead" : undefined;
}

// The next count references of the day, from one more than its highest
// number so far, or undefined when there are not that many left. The caller
// holds the org's clock row, as everything that writes jobs does, so no other
// job takes them meanwhile.
export async function nextReferences(
  tx: Database,
  orgId: OrgId,
  day: string,
  count: number,
): Promise<string[] | undefined> {
  const pattern = `^${referencePrefix(day)}([0-9]{4})$`;
  const [row] = await tx
    .select({
      last: sql<number | null>`max(substring(${job.reference} from ${pattern}::text)::integer)`,
    })
    .from(job)
    .where(inOrg(job.orgId, orgId, eq(job.day, day)));
  const last = row?.last ?? 0;
  if (last + count > MAX_JOBS_PER_DAY) return undefined;
  return Array.from({ length: count }, (_, index) => referenceOf(day, last + index + 1));
}

async function detail(tx: Database, orgId: OrgId, jobId: string): Promise<CreateResult> {
  const found = await findJob(tx, orgId, jobId);
  if (found === undefined) throw new Error("the created job is not in its organisation");
  return { ok: true, job: found };
}

// Creates the job, or says why not. A refusal changes nothing and does not use
// up the key.
export function createJob(
  db: Database,
  orgId: OrgId,
  { job: asked, userId, key }: CreateRequest,
  wallNow?: Date,
): Promise<CreateResult> {
  return db.transaction(async (tx): Promise<CreateResult> => {
    const clock = await lockClock(tx, orgId, wallNow ?? new Date());
    // Read after any wait for the lock, so events are in the order they happened.
    const now = wallNow ?? new Date();

    const request = requestOf(asked);
    const earlier = await keyUse(tx, orgId, key, now);
    if (earlier !== undefined) {
      if (earlier.request !== request || earlier.jobId === null) {
        return { ok: false, code: "key_reused" };
      }
      return detail(tx, orgId, earlier.jobId);
    }

    const occurredAt = simulatedAt(clock, now);
    const { service, windowStartsAt, customerName, address, postcode } = asked;
    const reason = windowRefusal(windowStartsAt, occurredAt);
    if (reason !== undefined) return { ok: false, code: "refused", reason };
    const day = leedsDay(windowStartsAt);
    const [reference] = (await nextReferences(tx, orgId, day, 1)) ?? [];
    if (reference === undefined) return { ok: false, code: "refused", reason: "day_full" };

    const jobId = crypto.randomUUID();
    await tx.insert(job).values({
      id: jobId,
      orgId,
      reference,
      customerName,
      address,
      postcode,
      location: pointFor(postcode),
      service,
      day,
      windowStartsAt,
      windowEndsAt: minutesAfter(windowStartsAt, WINDOW_MINUTES[service]),
    });
    await tx.insert(jobEvent).values({
      orgId,
      jobId,
      type: "create",
      actor: "dispatcher",
      actorUserId: userId,
      occurredAt,
    });
    await rememberKey(tx, orgId, key, { request, jobId }, now);
    return detail(tx, orgId, jobId);
  });
}
