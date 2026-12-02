import type { Database } from "../client.ts";
import type { OrgId } from "../org-scope.ts";
import type { LngLat } from "../schema/columns.ts";
import { depot, driver, shift, vehicle } from "../schema/index.ts";

// Fleet rows for data access tests. 2.6 replaces these with factories.

// Leeds railway station.
export const STATION: LngLat = [-1.5475, 53.7952];

// A shift on 2 December 2026 (GMT, so Leeds time equals UTC).
export const DAY = "2026-12-02";
export const STARTS_AT = new Date("2026-12-02T07:00:00Z");
export const ENDS_AT = new Date("2026-12-02T17:00:00Z");

export async function addDepot(db: Database, orgId: OrgId, location: LngLat = STATION) {
  const [row] = await db
    .insert(depot)
    .values({
      orgId,
      name: "Depot",
      address: "1 Test Street, Leeds",
      postcode: "LS1 1AA",
      location,
    })
    .returning();
  if (row === undefined) throw new Error("depot not created");
  return row;
}

export async function addDriver(db: Database, orgId: OrgId, name = "Test Driver") {
  const [row] = await db.insert(driver).values({ orgId, name }).returning({ id: driver.id });
  if (row === undefined) throw new Error("driver not created");
  return row.id;
}

export async function addVehicle(db: Database, orgId: OrgId, registration = "TE57 VAN") {
  const [row] = await db
    .insert(vehicle)
    .values({ orgId, registration })
    .returning({ id: vehicle.id });
  if (row === undefined) throw new Error("vehicle not created");
  return row.id;
}

export function shiftValues(orgId: OrgId, driverId: string, vehicleId: string) {
  return { orgId, driverId, vehicleId, day: DAY, startsAt: STARTS_AT, endsAt: ENDS_AT };
}

// A driver and a van with a shift on DAY. Returns the driver id.
export async function addDriverOnShift(db: Database, orgId: OrgId, registration = "TE57 VAN") {
  const driverId = await addDriver(db, orgId);
  await db
    .insert(shift)
    .values(shiftValues(orgId, driverId, await addVehicle(db, orgId, registration)));
  return driverId;
}
