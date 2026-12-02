import type { Database } from "../client.ts";
import type { OrgId } from "../org-scope.ts";
import type { LngLat } from "../schema/columns.ts";
import { depot, driver, shift, vehicle } from "../schema/index.ts";
import { one } from "./one.ts";

// Factories for the fleet tables. Each writes a row that passes every
// constraint; overrides win.

// Leeds railway station.
export const STATION: LngLat = [-1.5475, 53.7952];

// The day factory rows fall on: 2 December 2026 (GMT, so Leeds time equals UTC).
export const DAY = "2026-12-02";
export const STARTS_AT = new Date("2026-12-02T07:00:00Z");
export const ENDS_AT = new Date("2026-12-02T17:00:00Z");

// What an org-scoped factory takes: the row's organisation, and any column to
// override.
export type Overrides<T> = Partial<T> & { orgId: OrgId };

export async function createDepot(db: Database, overrides: Overrides<typeof depot.$inferInsert>) {
  const rows = await db
    .insert(depot)
    .values({
      name: "Depot",
      address: "1 Test Street, Leeds",
      postcode: "LS1 1AA",
      location: STATION,
      ...overrides,
    })
    .returning();
  return one(rows, "depot");
}

export async function createDriver(db: Database, overrides: Overrides<typeof driver.$inferInsert>) {
  const rows = await db
    .insert(driver)
    .values({ name: "Test Driver", ...overrides })
    .returning();
  return one(rows, "driver");
}

// The default registration is random, so an org can have any number of vans.
export async function createVehicle(
  db: Database,
  overrides: Overrides<typeof vehicle.$inferInsert>,
) {
  const rows = await db
    .insert(vehicle)
    .values({
      registration: `TE ${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      ...overrides,
    })
    .returning();
  return one(rows, "vehicle");
}

// A shift on DAY. Makes its own driver and van unless overrides name them.
export async function createShift(db: Database, overrides: Overrides<typeof shift.$inferInsert>) {
  const { orgId } = overrides;
  const driverId = overrides.driverId ?? (await createDriver(db, { orgId })).id;
  const vehicleId = overrides.vehicleId ?? (await createVehicle(db, { orgId })).id;
  const rows = await db
    .insert(shift)
    .values({ day: DAY, startsAt: STARTS_AT, endsAt: ENDS_AT, ...overrides, driverId, vehicleId })
    .returning();
  return one(rows, "shift");
}
