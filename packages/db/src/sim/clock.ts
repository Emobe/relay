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

// Sets a locked clock to run at speed. A clock already at that speed is left
// alone; otherwise it is re-anchored at its current simulated time, so the
// change is continuous (ADR 0005, Local runner).
export async function setSpeed(
  tx: Database,
  orgId: OrgId,
  clock: SimClock,
  speed: number,
  wallNow: Date,
): Promise<SimClock> {
  if (clock.speed === speed) return clock;
  const [updated] = await tx
    .update(simClock)
    .set({ anchorSimAt: simulatedAt(clock, wallNow), anchorWallAt: wallNow, speed })
    .where(inOrg(simClock.orgId, orgId))
    .returning();
  if (updated === undefined) throw new Error("the org's clock went away while locked");
  return updated;
}

// Every org with a clock, for the local runner to advance (ADR 0005). The one
// query across orgs in the simulation, by design: it returns ids only, and
// each org is then advanced on its own, scoped by that id. The ids come from
// the clock table, never from a request.
export async function clockedOrgs(db: Database): Promise<OrgId[]> {
  const rows = await db.select({ orgId: simClock.orgId }).from(simClock).orderBy(simClock.orgId);
  return rows.map((row) => row.orgId as OrgId);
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
