import { describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import type { Database } from "./client.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { job, jobEvent, member, organization, shift, user } from "./schema/index.ts";
import { TRACKING_TOKEN_PATTERN } from "./schema/jobs.ts";
import {
  addDriver,
  addDriverOnShift,
  constraintOf,
  createTestOrg,
  DAY,
  refusal,
  sqlStateOf,
  STATION,
  withRollback,
} from "./testing/index.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

type NewJob = typeof job.$inferInsert;
type NewEvent = typeof jobEvent.$inferInsert;

// A Standard AM job on DAY, unassigned.
function jobValues(orgId: OrgId, overrides: Partial<NewJob> = {}): NewJob {
  return {
    orgId,
    reference: `NL-${crypto.randomUUID().slice(0, 8)}`,
    customerName: "Test Customer",
    address: "2 Test Road, Leeds",
    postcode: "LS6 2AA",
    location: STATION,
    service: "standard",
    day: DAY,
    windowStartsAt: new Date("2026-12-02T09:00:00Z"),
    windowEndsAt: new Date("2026-12-02T12:00:00Z"),
    ...overrides,
  };
}

// What a job on a van carries, for a driver on shift on DAY.
const onVan = (driverId: string) => ({
  status: "assigned" as const,
  driverId,
  scheduledStopAt: new Date("2026-12-02T10:00:00Z"),
});

async function addJob(db: Database, values: NewJob) {
  const [row] = await db.insert(job).values(values).returning();
  if (row === undefined) throw new Error("job not created");
  return row;
}

async function addEvent(db: Database, values: NewEvent) {
  const [row] = await db.insert(jobEvent).values(values).returning();
  if (row === undefined) throw new Error("event not created");
  return row;
}

const systemEvent = (orgId: OrgId, jobId: string, overrides: Partial<NewEvent> = {}): NewEvent => ({
  orgId,
  jobId,
  type: "create",
  actor: "system",
  occurredAt: new Date("2026-12-02T08:00:00Z"),
  ...overrides,
});

async function userIdOf(db: Database, memberId: string) {
  const [row] = await db
    .select({ userId: member.userId })
    .from(member)
    .where(eq(member.id, memberId));
  if (row === undefined) throw new Error("member not found");
  return row.userId;
}

describe("job", () => {
  test("starts unassigned, with its location and an unguessable tracking token", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const first = await addJob(tx, jobValues(alpha.orgId));
      const second = await addJob(tx, jobValues(alpha.orgId));

      expect(first.status).toBe("created");
      expect(first.driverId).toBeNull();
      expect(first.location).toEqual(STATION);
      expect(first.trackingToken).toMatch(new RegExp(TRACKING_TOKEN_PATTERN));
      expect(second.trackingToken).not.toBe(first.trackingToken);
    });
  });

  test("a tracking token is unique across organisations and has the expected form", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const { trackingToken } = await addJob(tx, jobValues(alpha.orgId));

      const reused = await refusal(tx, (t) => addJob(t, jobValues(beta.orgId, { trackingToken })));
      expect(constraintOf(reused)).toBe("job_tracking_token_unique");
      const short = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { trackingToken: "guessable" })),
      );
      expect(constraintOf(short)).toBe("job_tracking_token_check");
    });
  });

  test("a reference is unique within an organisation, not across them", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      await addJob(tx, jobValues(alpha.orgId, { reference: "NL-000001" }));

      const repeated = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { reference: "NL-000001" })),
      );
      expect(constraintOf(repeated)).toBe("job_org_id_reference_unique");
      expect((await addJob(tx, jobValues(beta.orgId, { reference: "NL-000001" }))).orgId).toBe(
        beta.orgId,
      );
    });
  });

  test("refuses a service, status or failure reason the state machine does not know", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const { id } = await addJob(tx, jobValues(alpha.orgId));
      const failed = await addJob(
        tx,
        jobValues(alpha.orgId, {
          ...onVan(await addDriverOnShift(tx, alpha.orgId)),
          status: "failed",
          failureReason: "refused",
        }),
      );

      const service = await refusal(tx, (t) =>
        t.execute(sql`update job set service = 'express' where id = ${id}`),
      );
      expect(constraintOf(service)).toBe("job_service_check");
      const status = await refusal(tx, (t) =>
        t.execute(sql`update job set status = 'lost' where id = ${id}`),
      );
      expect(constraintOf(status)).toBe("job_status_check");
      const reason = await refusal(tx, (t) =>
        t.execute(sql`update job set failure_reason = 'weather' where id = ${failed.id}`),
      );
      expect(constraintOf(reason)).toBe("job_failure_reason_check");
    });
  });

  test("has a driver and a stop time exactly when it is on a van", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const driverId = await addDriverOnShift(tx, alpha.orgId);
      const van = onVan(driverId);
      await addJob(tx, jobValues(alpha.orgId, van));

      for (const values of [
        { ...van, driverId: null },
        { ...van, scheduledStopAt: null },
        { ...van, status: "created" as const },
        { ...van, status: "cancelled" as const },
      ]) {
        const refused = await refusal(tx, (t) => addJob(t, jobValues(alpha.orgId, values)));
        expect(constraintOf(refused)).toBe("job_on_a_van_check");
      }
    });
  });

  test("a failed job has a reason, and only a failed job has one", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const van = onVan(await addDriverOnShift(tx, alpha.orgId));

      const noReason = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { ...van, status: "failed" })),
      );
      expect(constraintOf(noReason)).toBe("job_failed_has_reason_check");
      const notFailed = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { ...van, failureReason: "refused" })),
      );
      expect(constraintOf(notFailed)).toBe("job_failed_has_reason_check");
      const failed = await addJob(
        tx,
        jobValues(alpha.orgId, { ...van, status: "failed", failureReason: "no_one_home" }),
      );
      expect(failed.failureReason).toBe("no_one_home");
    });
  });

  test("a delivered job has proof of delivery, and only a delivered job has it", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const van = {
        ...onVan(await addDriverOnShift(tx, alpha.orgId)),
        status: "delivered" as const,
      };
      const proof = { podRecipientName: "Sam Recipient", podSignature: "M 0 0 L 10 10" };

      const noSignature = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { ...van, podRecipientName: proof.podRecipientName })),
      );
      expect(constraintOf(noSignature)).toBe("job_proof_of_delivery_check");
      const notDelivered = await refusal(tx, (t) =>
        addJob(t, jobValues(alpha.orgId, { ...van, ...proof, status: "in_transit" })),
      );
      expect(constraintOf(notDelivered)).toBe("job_proof_of_delivery_check");
      expect((await addJob(tx, jobValues(alpha.orgId, { ...van, ...proof }))).podSignature).toBe(
        proof.podSignature,
      );
    });
  });

  test("a Same-day window is 2 hours and a Standard window is longer, at most 6", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const at = (time: string) => new Date(`2026-12-02T${time}:00Z`);
      const window = (service: "standard" | "same_day", from: string, to: string) =>
        jobValues(alpha.orgId, { service, windowStartsAt: at(from), windowEndsAt: at(to) });

      // Any time of day: the demo runs whenever someone visits.
      await addJob(tx, window("same_day", "21:00", "23:00"));
      await addJob(tx, window("standard", "01:00", "07:00"));
      for (const refused of [
        window("same_day", "10:00", "11:00"),
        window("same_day", "10:00", "13:00"),
        window("standard", "10:00", "12:00"),
        window("standard", "10:00", "16:01"),
        window("standard", "12:00", "09:00"),
      ]) {
        expect(constraintOf(await refusal(tx, (t) => addJob(t, refused)))).toBe("job_window_check");
      }
    });
  });

  test("its day is the date in Leeds on which the window starts", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      // 23:30 UTC on 1 July is 00:30 on 2 July in Leeds (BST).
      const summer = jobValues(alpha.orgId, {
        service: "same_day",
        windowStartsAt: new Date("2026-07-01T23:30:00Z"),
        windowEndsAt: new Date("2026-07-02T01:30:00Z"),
      });
      const wrongDay = await refusal(tx, (t) => addJob(t, { ...summer, day: "2026-07-01" }));
      expect(constraintOf(wrongDay)).toBe("job_day_check");
      await addJob(tx, { ...summer, day: "2026-07-02" });
    });
  });

  test("goes only to a driver of its own organisation who has a shift that day", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const offShift = await addDriver(tx, alpha.orgId, "Off Shift");
      const betaDriver = await addDriverOnShift(tx, beta.orgId);
      const alphaDriver = await addDriverOnShift(tx, alpha.orgId);

      for (const driverId of [offShift, betaDriver]) {
        const refused = await refusal(tx, (t) =>
          addJob(t, jobValues(alpha.orgId, onVan(driverId))),
        );
        expect(constraintOf(refused)).toBe("job_shift_fk");
      }
      const nextDay = await refusal(tx, (t) =>
        addJob(
          t,
          jobValues(alpha.orgId, {
            ...onVan(alphaDriver),
            day: "2026-12-03",
            windowStartsAt: new Date("2026-12-03T09:00:00Z"),
            windowEndsAt: new Date("2026-12-03T12:00:00Z"),
          }),
        ),
      );
      expect(constraintOf(nextDay)).toBe("job_shift_fk");

      await addJob(tx, jobValues(alpha.orgId, onVan(alphaDriver)));
      const shiftDeleted = await refusal(tx, (t) =>
        t.delete(shift).where(eq(shift.driverId, alphaDriver)),
      );
      expect(constraintOf(shiftDeleted)).toBe("job_shift_fk");
    });
  });
});

describe("job event", () => {
  test("the system acts with no user; a dispatcher acts as a member of the organisation", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const userId = await userIdOf(tx, alpha.memberId);
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId));

      expect((await addEvent(tx, systemEvent(alpha.orgId, jobId))).actorUserId).toBeNull();
      const dispatched = await addEvent(
        tx,
        systemEvent(alpha.orgId, jobId, {
          type: "cancel",
          actor: "dispatcher",
          actorUserId: userId,
        }),
      );
      expect(dispatched.actorUserId).toBe(userId);

      const noUser = await refusal(tx, (t) =>
        addEvent(t, systemEvent(alpha.orgId, jobId, { actor: "dispatcher" })),
      );
      expect(constraintOf(noUser)).toBe("job_event_dispatcher_has_user_check");
      const systemWithUser = await refusal(tx, (t) =>
        addEvent(t, systemEvent(alpha.orgId, jobId, { actorUserId: userId })),
      );
      expect(constraintOf(systemWithUser)).toBe("job_event_dispatcher_has_user_check");
    });
  });

  test("a fail event has a reason, and only a fail event has one", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId));

      const noReason = await refusal(tx, (t) =>
        addEvent(t, systemEvent(alpha.orgId, jobId, { type: "fail" })),
      );
      expect(constraintOf(noReason)).toBe("job_event_fail_has_reason_check");
      const notFail = await refusal(tx, (t) =>
        addEvent(t, systemEvent(alpha.orgId, jobId, { failureReason: "refused" })),
      );
      expect(constraintOf(notFail)).toBe("job_event_fail_has_reason_check");
      const failed = await addEvent(
        tx,
        systemEvent(alpha.orgId, jobId, { type: "fail", failureReason: "access_problem" }),
      );
      expect(failed.failureReason).toBe("access_problem");
    });
  });

  test("refuses a type or actor the state machine does not know", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId));
      const insert = (type: string, actor: string) =>
        refusal(tx, (t) =>
          t.execute(sql`insert into job_event (org_id, job_id, type, actor, occurred_at)
            values (${alpha.orgId}, ${jobId}, ${type}, ${actor}, now())`),
        );

      expect(constraintOf(await insert("teleport", "system"))).toBe("job_event_type_check");
      expect(constraintOf(await insert("create", "driver"))).toBe("job_event_actor_check");
    });
  });

  test("cannot belong to another organisation's job or name another organisation's user", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const { id: alphaJob } = await addJob(tx, jobValues(alpha.orgId));
      const { id: betaJob } = await addJob(tx, jobValues(beta.orgId));

      const foreignJob = await refusal(tx, (t) => addEvent(t, systemEvent(alpha.orgId, betaJob)));
      expect(constraintOf(foreignJob)).toBe("job_event_job_fk");
      const foreignUser = await refusal(tx, (t) =>
        addEvent(
          t,
          systemEvent(alpha.orgId, alphaJob, {
            type: "cancel",
            actor: "dispatcher",
            actorUserId: crypto.randomUUID(),
          }),
        ),
      );
      expect(constraintOf(foreignUser)).toBe("job_event_actor_fk");
      const betaUser = await userIdOf(tx, beta.memberId);
      const otherOrgsUser = await refusal(tx, (t) =>
        addEvent(
          t,
          systemEvent(alpha.orgId, alphaJob, {
            type: "cancel",
            actor: "dispatcher",
            actorUserId: betaUser,
          }),
        ),
      );
      expect(constraintOf(otherOrgsUser)).toBe("job_event_actor_fk");
    });
  });

  test("is append-only: never updated, deleted only with its job", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId));
      const event = await addEvent(tx, systemEvent(alpha.orgId, jobId));

      const updated = await refusal(tx, (t) =>
        t.update(jobEvent).set({ actor: "system" }).where(eq(jobEvent.id, event.id)),
      );
      expect(sqlStateOf(updated)).toBe("23001");
      const deleted = await refusal(tx, (t) => t.delete(jobEvent).where(eq(jobEvent.id, event.id)));
      expect(sqlStateOf(deleted)).toBe("23001");

      await tx.delete(job).where(eq(job.id, jobId));
      expect(await tx.select().from(jobEvent).where(eq(jobEvent.id, event.id))).toEqual([]);
    });
  });

  test("a user who has changed a job cannot be deleted, so the history stays whole", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const userId = await userIdOf(tx, alpha.memberId);
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId));
      await addEvent(
        tx,
        systemEvent(alpha.orgId, jobId, {
          type: "cancel",
          actor: "dispatcher",
          actorUserId: userId,
        }),
      );

      const refused = await refusal(tx, (t) => t.delete(user).where(eq(user.id, userId)));
      expect(constraintOf(refused)).toBe("job_event_actor_fk");
    });
  });
});

describe("org scoping", () => {
  test("inOrg finds only the organisation's own jobs and events", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const beta = await createTestOrg(tx, "Beta");
      const alphaJob = await addJob(tx, jobValues(alpha.orgId, { reference: "NL-ALPHA" }));
      const betaJob = await addJob(tx, jobValues(beta.orgId, { reference: "NL-BETA" }));
      await addEvent(tx, systemEvent(alpha.orgId, alphaJob.id));
      await addEvent(tx, systemEvent(beta.orgId, betaJob.id));

      const jobs = await tx
        .select()
        .from(job)
        .where(inOrg(job.orgId, alpha.orgId, eq(job.day, DAY)));
      expect(jobs.map((j) => j.reference)).toEqual(["NL-ALPHA"]);
      const events = await tx.select().from(jobEvent).where(inOrg(jobEvent.orgId, alpha.orgId));
      expect(events.map((e) => e.jobId)).toEqual([alphaJob.id]);
      const lookup = await tx
        .select()
        .from(job)
        .where(inOrg(job.orgId, alpha.orgId, eq(job.id, betaJob.id)));
      expect(lookup).toEqual([]);
    });
  });

  test("deleting an organisation removes its jobs and their history", async () => {
    await withRollback(async (tx) => {
      const alpha = await createTestOrg(tx, "Alpha");
      const userId = await userIdOf(tx, alpha.memberId);
      const driverId = await addDriverOnShift(tx, alpha.orgId);
      const { id: jobId } = await addJob(tx, jobValues(alpha.orgId, onVan(driverId)));
      await addEvent(tx, systemEvent(alpha.orgId, jobId));
      await addEvent(
        tx,
        systemEvent(alpha.orgId, jobId, {
          type: "assign",
          actor: "dispatcher",
          actorUserId: userId,
        }),
      );

      await tx.delete(organization).where(eq(organization.id, alpha.orgId));
      for (const table of [job, jobEvent]) {
        expect(await tx.select().from(table).where(inOrg(table.orgId, alpha.orgId))).toEqual([]);
      }
    });
  });
});
