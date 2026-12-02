import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { at, createdAt, id, point } from "./columns.ts";
import { orgId } from "./org-id.ts";

// The courier's fleet: its depot, drivers, vans and their shifts. Every row
// carries org_id (invariant 2). Drivers are simulated records, not users.

// One depot per organisation: PRODUCT.md rules out multiple depots.
export const depot = pgTable("depot", {
  id: id(),
  orgId: orgId().unique(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  postcode: text("postcode").notNull(),
  location: point("location").notNull(),
  createdAt: createdAt(),
});

// Unique on (org_id, id) so a shift can reference a driver and a van of its
// own organisation only, enforced by the database.
export const driver = pgTable(
  "driver",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (table) => [unique("driver_org_id_id_unique").on(table.orgId, table.id)],
);

export const vehicle = pgTable(
  "vehicle",
  {
    id: id(),
    orgId: orgId(),
    registration: text("registration").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("vehicle_org_id_id_unique").on(table.orgId, table.id),
    unique("vehicle_org_id_registration_unique").on(table.orgId, table.registration),
  ],
);

// A driver in a van for one working day. day is the date in Leeds on which the
// shift starts, so "today's shifts" is a plain equality.
export const shift = pgTable(
  "shift",
  {
    id: id(),
    orgId: orgId(),
    driverId: uuid("driver_id").notNull(),
    vehicleId: uuid("vehicle_id").notNull(),
    day: date("day").notNull(),
    startsAt: at("starts_at").notNull(),
    endsAt: at("ends_at").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "shift_driver_fk",
      columns: [table.orgId, table.driverId],
      foreignColumns: [driver.orgId, driver.id],
    }),
    foreignKey({
      name: "shift_vehicle_fk",
      columns: [table.orgId, table.vehicleId],
      foreignColumns: [vehicle.orgId, vehicle.id],
    }),
    unique("shift_driver_id_day_unique").on(table.driverId, table.day),
    unique("shift_vehicle_id_day_unique").on(table.vehicleId, table.day),
    // What a job assigned to a driver references: that driver's shift on the
    // job's day, in the same organisation.
    unique("shift_org_id_driver_id_day_unique").on(table.orgId, table.driverId, table.day),
    index("shift_org_id_day_idx").on(table.orgId, table.day),
    check("shift_ends_after_start_check", sql`${table.endsAt} > ${table.startsAt}`),
    check(
      "shift_day_check",
      sql`${table.day} = (${table.startsAt} at time zone 'Europe/London')::date`,
    ),
  ],
);
