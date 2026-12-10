import { type FailureReason, type JobStatus, transition } from "@relay/shared/jobs";
import { simulatedAt } from "@relay/sim/clock";
import { type Move, stateAt, vanDay } from "@relay/sim/van-day";
import { and, eq, exists, inArray, lte, max, or, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { job, jobEvent, shift, simClock, vehicle } from "../schema/index.ts";
import { lockClock, setSpeed, type SimClock } from "./clock.ts";

// Applies the simulation to one organisation (ADR 0005, Applying it). The pure
// core in @relay/sim decides what each van has done by the org's simulated
// now; this writes the moves not yet applied, each through the shared state
// machine as "system" with its event in the same transaction (invariant 4).
// Moves are chosen from each job's current status, so advancing twice to the
// same time changes nothing (invariant 5).

// Statuses the simulation still has moves for.
const OPEN: JobStatus[] = ["assigned", "picked_up", "in_transit"];

export interface JobChange {
  id: string;
  status: JobStatus;
  // When the last move happened, in simulated time.
  at: Date;
}

export interface Advanced {
  simulatedAt: Date;
  changes: JobChange[];
}

export type AdvanceResult = { skipped: true } | ({ skipped: false } & Advanced);

export interface AdvanceOptions {
  // Skip if the org was advanced less than this long ago, in wall time.
  minIntervalMs: number;
  // The speed the org's clock should run at. A clock at another speed is
  // re-anchored at its current simulated time, so it never jumps or goes back.
  speed?: number;
  wallNow?: Date;
}

interface VanJob {
  id: string;
  reference: string;
  customerName: string;
  location: [number, number];
  scheduledStopAt: Date | null;
  status: JobStatus;
  assignedAt: Date | null;
}

interface Van {
  registration: string;
  day: string;
  startsAt: Date;
  jobs: VanJob[];
}

// One job's pending moves, to be written only if it is still in fromStatus.
export interface PlannedChange {
  jobId: string;
  fromStatus: JobStatus;
  toStatus: JobStatus;
  failureReason: FailureReason | null;
  podRecipientName: string | null;
  podSignature: string | null;
  moves: Move[];
}

// The shifts that have started by `at` and still have open jobs, each with
// every job on that van that day: finished stops shape the times of later ones.
async function loadVans(tx: Database, orgId: OrgId, at: Date): Promise<Van[]> {
  const shifts = await tx
    .select({
      driverId: shift.driverId,
      day: shift.day,
      startsAt: shift.startsAt,
      registration: vehicle.registration,
    })
    .from(shift)
    .innerJoin(vehicle, and(eq(vehicle.orgId, shift.orgId), eq(vehicle.id, shift.vehicleId)))
    .where(
      inOrg(
        shift.orgId,
        orgId,
        lte(shift.startsAt, at),
        exists(
          tx
            .select({ one: sql`1` })
            .from(job)
            .where(
              and(
                eq(job.orgId, shift.orgId),
                eq(job.driverId, shift.driverId),
                eq(job.day, shift.day),
                inArray(job.status, OPEN),
              ),
            ),
        ),
      ),
    );
  if (shifts.length === 0) return [];

  const rows = await tx
    .select({
      id: job.id,
      reference: job.reference,
      customerName: job.customerName,
      location: job.location,
      scheduledStopAt: job.scheduledStopAt,
      status: job.status,
      driverId: job.driverId,
      day: job.day,
    })
    .from(job)
    .where(
      inOrg(
        job.orgId,
        orgId,
        or(...shifts.map((van) => and(eq(job.driverId, van.driverId), eq(job.day, van.day)))),
      ),
    );

  // When each job was last assigned: its pick up can be no earlier.
  const assigns = await tx
    .select({ jobId: jobEvent.jobId, at: max(jobEvent.occurredAt) })
    .from(jobEvent)
    .where(
      inOrg(
        jobEvent.orgId,
        orgId,
        eq(jobEvent.type, "assign"),
        inArray(
          jobEvent.jobId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .groupBy(jobEvent.jobId);
  const assignedAt = new Map(assigns.map((row) => [row.jobId, row.at]));

  return shifts.map((van) => ({
    registration: van.registration,
    day: van.day,
    startsAt: van.startsAt,
    jobs: rows
      .filter((row) => row.driverId === van.driverId && row.day === van.day)
      .map((row) => ({ ...row, assignedAt: assignedAt.get(row.id) ?? null })),
  }));
}

// Where each status sits in a stop's three moves: pick up, start delivery,
// then deliver or fail. A finished job has none left.
const MOVES_DONE: Partial<Record<JobStatus, number>> = { assigned: 0, picked_up: 1, in_transit: 2 };

// What the core says each van's jobs should have done by `at`, less what they
// already have. Every move is checked against the state machine as "system".
function planChanges(vans: readonly Van[], at: Date): PlannedChange[] {
  return vans.flatMap((van) => {
    const byReference = new Map(van.jobs.map((row) => [row.reference, row]));
    const stops = van.jobs.map((row) => {
      if (row.scheduledStopAt === null || row.assignedAt === null) {
        throw new Error(`job ${row.reference} is on a van with no stop time or assign event`);
      }
      return {
        reference: row.reference,
        customerName: row.customerName,
        location: row.location,
        scheduledAt: row.scheduledStopAt,
        assignedAt: row.assignedAt,
      };
    });
    const day = vanDay(
      { registration: van.registration, day: van.day, startsAt: van.startsAt },
      stops,
    );

    return stateAt(day, at).flatMap((stop): PlannedChange[] => {
      const row = byReference.get(stop.reference);
      const done = row === undefined ? undefined : MOVES_DONE[row.status];
      if (row === undefined || done === undefined) return [];
      const moves = stop.due.slice(done);
      if (moves.length === 0) return [];

      let status = row.status;
      for (const move of moves) {
        const result = transition(status, move.action, "system");
        if (!result.ok) {
          throw new Error(
            `simulation move refused: ${move.action.type} from ${status} on ${row.reference} (${result.code})`,
          );
        }
        status = result.status;
      }
      const { outcome } = stop;
      return [
        {
          jobId: row.id,
          fromStatus: row.status,
          toStatus: status,
          failureReason: status === "failed" && outcome.type === "fail" ? outcome.reason : null,
          podRecipientName:
            status === "delivered" && outcome.type === "deliver" ? outcome.recipientName : null,
          podSignature:
            status === "delivered" && outcome.type === "deliver" ? outcome.signature : null,
          moves,
        },
      ];
    });
  });
}

// Moves are in time order.
function lastMoveAt(moves: readonly Move[]): Date {
  const last = moves.at(-1);
  if (last === undefined) throw new Error("a planned change has at least one move");
  return last.at;
}

// Writes the planned changes in one statement, each only if its job is still
// in the status it was read in, then the events for the jobs that matched.
export async function applyChanges(
  tx: Database,
  orgId: OrgId,
  changes: readonly PlannedChange[],
): Promise<JobChange[]> {
  if (changes.length === 0) return [];
  const values = sql.join(
    changes.map(
      (change) =>
        sql`(${change.jobId}::uuid, ${change.fromStatus}, ${change.toStatus}, ${change.failureReason}, ${change.podRecipientName}, ${change.podSignature})`,
    ),
    sql`, `,
  );
  const updated = await tx.execute<{ id: string }>(sql`
    update ${job} set
      status = v.to_status,
      failure_reason = v.failure_reason,
      pod_recipient_name = v.pod_recipient_name,
      pod_signature = v.pod_signature,
      updated_at = now()
    from (values ${values}) as v(id, from_status, to_status, failure_reason, pod_recipient_name, pod_signature)
    where ${job.orgId} = ${orgId} and ${job.id} = v.id and ${job.status} = v.from_status
    returning ${job.id}
  `);
  const applied = new Set(updated.map((row) => row.id));
  const written = changes.filter((change) => applied.has(change.jobId));
  if (written.length === 0) return [];

  await tx.insert(jobEvent).values(
    written.flatMap((change) =>
      change.moves.map((move) => ({
        orgId,
        jobId: change.jobId,
        type: move.action.type,
        failureReason: move.action.type === "fail" ? move.action.reason : null,
        actor: "system" as const,
        occurredAt: move.at,
      })),
    ),
  );
  return written.map((change) => ({
    id: change.jobId,
    status: change.toStatus,
    at: lastMoveAt(change.moves),
  }));
}

// Advances the org to its simulated now, in the caller's transaction, which
// already holds the org's clock row.
export async function advanceLocked(
  tx: Database,
  orgId: OrgId,
  clock: SimClock,
  wallNow: Date,
): Promise<Advanced> {
  const at = simulatedAt(clock, wallNow);
  const changes = await applyChanges(tx, orgId, planChanges(await loadVans(tx, orgId, at), at));
  await tx
    .update(simClock)
    .set({ advancedTo: at, advancedAt: wallNow })
    .where(inOrg(simClock.orgId, orgId));
  return { simulatedAt: at, changes };
}

// Advances the org to its simulated now, in one transaction that holds the
// org's clock row, so two advances never overlap and the second sees the
// first's work.
export function advanceOrg(
  db: Database,
  orgId: OrgId,
  { minIntervalMs, speed, wallNow = new Date() }: AdvanceOptions,
): Promise<AdvanceResult> {
  return db.transaction(async (tx): Promise<AdvanceResult> => {
    const locked = await lockClock(tx, orgId, wallNow);
    const clock = speed === undefined ? locked : await setSpeed(tx, orgId, locked, speed, wallNow);
    if (
      clock.advancedAt !== null &&
      wallNow.getTime() - clock.advancedAt.getTime() < minIntervalMs
    ) {
      return { skipped: true };
    }
    return { skipped: false, ...(await advanceLocked(tx, orgId, clock, wallNow)) };
  });
}
