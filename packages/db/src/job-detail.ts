import {
  type Actor,
  type FailureReason,
  JOB_EVENT_TYPES,
  type JobEventType,
} from "@relay/shared/jobs";
import { and, eq } from "drizzle-orm";
import type { Database } from "./client.ts";
import { driverOfJob, type JobSummary, summaryFields, toSummary } from "./job-list.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { driver, job, jobEvent, member, user } from "./schema/index.ts";

// One job of the organisation with its history and proof of delivery (roadmap
// 5.2), scoped by the org id from the session (ADR 0003, invariant 2).

// One change to the job, as its timeline shows it: no event, user or org id.
export interface JobEvent {
  type: JobEventType;
  occurredAt: Date;
  actor: Actor;
  // Null when the actor is the system.
  dispatcherName: string | null;
  failureReason: FailureReason | null;
}

export interface JobDetail extends JobSummary {
  proofOfDelivery: { recipientName: string; signature: string } | null;
  // Oldest first.
  events: JobEvent[];
}

type Ordered = Pick<JobEvent, "type" | "occurredAt"> & { createdAt: Date };

// Events can share a time: a job assigned while its van waits is picked up and
// set off with at that same instant. Then the one written first comes first,
// and of those written together, the earlier in a job's life.
const inOrder = (a: Ordered, b: Ordered) =>
  a.occurredAt.getTime() - b.occurredAt.getTime() ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  JOB_EVENT_TYPES.indexOf(a.type) - JOB_EVENT_TYPES.indexOf(b.type);

// The job, or undefined when the organisation has none with this id, including
// when it belongs to another. One statement, so the status and the history
// always agree, whatever the simulation writes meanwhile.
export async function findJob(
  db: Database,
  orgId: OrgId,
  jobId: string,
): Promise<JobDetail | undefined> {
  const rows = await db
    .select({
      summary: summaryFields,
      recipientName: job.podRecipientName,
      signature: job.podSignature,
      event: {
        type: jobEvent.type,
        occurredAt: jobEvent.occurredAt,
        createdAt: jobEvent.createdAt,
        actor: jobEvent.actor,
        failureReason: jobEvent.failureReason,
      },
      dispatcherName: user.name,
    })
    .from(job)
    .leftJoin(driver, driverOfJob)
    .leftJoin(jobEvent, and(eq(jobEvent.orgId, job.orgId), eq(jobEvent.jobId, job.id)))
    .leftJoin(
      member,
      and(eq(member.organizationId, jobEvent.orgId), eq(member.userId, jobEvent.actorUserId)),
    )
    .leftJoin(user, eq(user.id, member.userId))
    .where(inOrg(job.orgId, orgId, eq(job.id, jobId)));

  const first = rows[0];
  if (first === undefined) return undefined;
  const { summary, recipientName, signature } = first;
  const events = rows
    .flatMap(({ event, dispatcherName }) => (event === null ? [] : [{ ...event, dispatcherName }]))
    .sort(inOrder)
    .map(({ type, occurredAt, actor, dispatcherName, failureReason }) => ({
      type,
      occurredAt,
      actor,
      dispatcherName,
      failureReason,
    }));
  return {
    ...toSummary(summary),
    proofOfDelivery:
      recipientName === null || signature === null ? null : { recipientName, signature },
    events,
  };
}
