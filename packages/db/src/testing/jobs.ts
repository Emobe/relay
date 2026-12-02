import type { Database } from "../client.ts";
import { job, jobEvent } from "../schema/index.ts";
import { DAY, type Overrides, STATION } from "./fleet.ts";
import { one } from "./one.ts";

// Factories for jobs and their events, written straight to the tables to test
// constraints and data access. Real histories are built through the state
// machine, as the seed does (invariant 4).

// A Standard AM job on DAY, unassigned, with a random reference.
export async function createJob(db: Database, overrides: Overrides<typeof job.$inferInsert>) {
  const rows = await db
    .insert(job)
    .values({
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
    })
    .returning();
  return one(rows, "job");
}

// The overrides for a job on a van, for a driver on shift on DAY.
export const onVan = (driverId: string) => ({
  status: "assigned" as const,
  driverId,
  scheduledStopAt: new Date("2026-12-02T10:00:00Z"),
});

type NewEvent = typeof jobEvent.$inferInsert;

// The system creating jobId on DAY.
export async function createJobEvent(
  db: Database,
  overrides: Overrides<NewEvent> & Pick<NewEvent, "jobId">,
) {
  const rows = await db
    .insert(jobEvent)
    .values({
      type: "create",
      actor: "system",
      occurredAt: new Date("2026-12-02T08:00:00Z"),
      ...overrides,
    })
    .returning();
  return one(rows, "job event");
}
