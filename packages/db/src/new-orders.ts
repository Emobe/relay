import { SAME_DAY_WINDOW_MINUTES } from "@relay/shared/jobs";
import { simulatedAt } from "@relay/sim/clock";
import { fakeOrderAddress, fakePerson, pointFor } from "@relay/sim/fake";
import { createRandom, type Random } from "@relay/sim/random";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { Database } from "./client.ts";
import { batchOf, keyUse, rememberBatch, rememberKey } from "./idempotency.ts";
import { nextReferences } from "./job-create.ts";
import { driverOfJob, type JobSummary, summaryFields, toSummary } from "./job-list.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { driver, job, jobEvent } from "./schema/index.ts";
import { leedsDay, minutesAfter } from "./seed/leeds-time.ts";
import { lockClock } from "./sim/clock.ts";

// "New orders" (roadmap 5.5): a dispatcher brings in a batch of fake same-day
// orders, unassigned (PRODUCT.md, Dispatch board; invariant 10). The jobs and
// their create events are written in one transaction (invariant 4), scoped by
// the org id from the session (ADR 0003, invariant 2). Nothing assigns them.

export interface OrdersRequest {
  // The dispatcher's user id: a member of the organisation.
  userId: string;
  // A uuid the client makes for each press and repeats when it retries it.
  key: string;
}

// How many orders one press brings in.
export const BATCH_SIZE = 5;
// Unassigned jobs a day may have before a press is refused, so repeated presses
// cannot fill the database.
export const MAX_WAITING = 60;

export const ORDERS_REFUSALS = [
  // The day already has MAX_WAITING unassigned jobs, or would with these.
  "too_many_waiting",
  // Every reference of the day is taken.
  "day_full",
] as const;
export type OrdersRefusal = (typeof ORDERS_REFUSALS)[number];

export type OrdersResult =
  | { ok: true; jobs: JobSummary[] }
  // The key was already used, for something else.
  | { ok: false; code: "key_reused" }
  | { ok: false; code: "refused"; reason: OrdersRefusal };

// What a key used for a batch was used for. A batch takes no input.
const REQUEST = "new-orders";

const QUARTER_HOUR = 15 * 60_000;
// The latest a window starts, in quarter hours after the next one.
const LATEST_START_QUARTERS = 4;

interface Order {
  customerName: string;
  address: string;
  postcode: string;
  windowStartsAt: Date;
  day: string;
}

// A same-day window starts on a quarter hour, from the next one after now to
// an hour after that.
function fakeOrder(random: Random, now: Date): Order {
  const nextQuarter = Math.ceil(now.getTime() / QUARTER_HOUR) * QUARTER_HOUR;
  const windowStartsAt = new Date(
    nextQuarter + random.int(0, LATEST_START_QUARTERS) * QUARTER_HOUR,
  );
  return {
    customerName: fakePerson(random),
    ...fakeOrderAddress(random),
    windowStartsAt,
    day: leedsDay(windowStartsAt),
  };
}

// The orders of a batch, soonest window first.
function fakeOrders(key: string, now: Date): Order[] {
  const random = createRandom(`orders:${key}`);
  return Array.from({ length: BATCH_SIZE }, () => fakeOrder(random, now)).sort(
    (a, b) => a.windowStartsAt.getTime() - b.windowStartsAt.getTime(),
  );
}

async function waitingOn(tx: Database, orgId: OrgId, day: string): Promise<number> {
  const [row] = await tx
    .select({ waiting: count() })
    .from(job)
    .where(inOrg(job.orgId, orgId, and(eq(job.day, day), eq(job.status, "created"))));
  return row?.waiting ?? 0;
}

function referenceAt(references: readonly string[], index: number): string {
  const reference = references[index];
  if (reference === undefined) throw new RangeError("a reference for every order");
  return reference;
}

async function summariesOf(tx: Database, orgId: OrgId, ids: string[]): Promise<JobSummary[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select(summaryFields)
    .from(job)
    .leftJoin(driver, driverOfJob)
    .where(inOrg(job.orgId, orgId, inArray(job.id, ids)))
    .orderBy(asc(job.windowStartsAt), asc(job.reference));
  return rows.map(toSummary);
}

// Brings in a batch, or says why not. A refusal changes nothing and does not
// use up the key.
export function bringInOrders(
  db: Database,
  orgId: OrgId,
  { userId, key }: OrdersRequest,
  wallNow?: Date,
): Promise<OrdersResult> {
  return db.transaction(async (tx): Promise<OrdersResult> => {
    const clock = await lockClock(tx, orgId, wallNow ?? new Date());
    // Read after any wait for the lock, so events are in the order they happened.
    const now = wallNow ?? new Date();

    const earlier = await keyUse(tx, orgId, key, now);
    if (earlier !== undefined) {
      if (earlier.request !== REQUEST) return { ok: false, code: "key_reused" };
      return { ok: true, jobs: await summariesOf(tx, orgId, await batchOf(tx, orgId, key)) };
    }

    const occurredAt = simulatedAt(clock, now);
    const orders = fakeOrders(key, occurredAt);
    const days = [...new Set(orders.map((order) => order.day))];
    // Soonest first, like the orders, so the days come in order too.
    const references: string[] = [];
    for (const day of days) {
      const onDay = orders.filter((order) => order.day === day).length;
      if ((await waitingOn(tx, orgId, day)) + onDay > MAX_WAITING) {
        return { ok: false, code: "refused", reason: "too_many_waiting" };
      }
      const taken = await nextReferences(tx, orgId, day, onDay);
      if (taken === undefined) return { ok: false, code: "refused", reason: "day_full" };
      references.push(...taken);
    }

    const rows = orders.map(({ day, windowStartsAt, ...fields }, index) => ({
      ...fields,
      id: crypto.randomUUID(),
      orgId,
      reference: referenceAt(references, index),
      location: pointFor(fields.postcode),
      service: "same_day" as const,
      day,
      windowStartsAt,
      windowEndsAt: minutesAfter(windowStartsAt, SAME_DAY_WINDOW_MINUTES),
    }));
    await tx.insert(job).values(rows);
    await tx.insert(jobEvent).values(
      rows.map(({ id }) => ({
        orgId,
        jobId: id,
        type: "create" as const,
        actor: "dispatcher" as const,
        actorUserId: userId,
        occurredAt,
      })),
    );
    const ids = rows.map(({ id }) => id);
    // The key holds the first job too, so a reseed that deletes the batch
    // deletes the key, as with one job created (job-create.ts).
    await rememberKey(tx, orgId, key, { request: REQUEST, jobId: ids[0] ?? null }, now);
    await rememberBatch(tx, orgId, key, ids);
    return { ok: true, jobs: await summariesOf(tx, orgId, ids) };
  });
}
