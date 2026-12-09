import { simulatedAt } from "@relay/sim/clock";
import type { Database } from "../client.ts";
import { inOrg, type OrgId } from "../org-scope.ts";
import { simClock } from "../schema/index.ts";

export type SimClock = typeof simClock.$inferSelect;

// Locks the org's clock row for the rest of the transaction, creating it first
// if the org has none (anchored at the wall clock, speed 1). A second caller
// waits here until the first commits (ADR 0005, G1).
export async function lockClock(tx: Database, orgId: OrgId, wallNow: Date): Promise<SimClock> {
  await tx
    .insert(simClock)
    .values({ orgId, anchorSimAt: wallNow, anchorWallAt: wallNow })
    .onConflictDoNothing({ target: simClock.orgId });
  const [clock] = await tx
    .select()
    .from(simClock)
    .where(inOrg(simClock.orgId, orgId))
    .for("update");
  if (clock === undefined) throw new Error("the org's clock was not created");
  return clock;
}

// The org's simulated now. An org with no clock yet runs on the wall clock,
// which is where its clock starts when first used.
export async function orgNow(db: Database, orgId: OrgId, wallNow = new Date()): Promise<Date> {
  const [clock] = await db
    .select({
      anchorSimAt: simClock.anchorSimAt,
      anchorWallAt: simClock.anchorWallAt,
      speed: simClock.speed,
    })
    .from(simClock)
    .where(inOrg(simClock.orgId, orgId));
  return clock === undefined ? wallNow : simulatedAt(clock, wallNow);
}
