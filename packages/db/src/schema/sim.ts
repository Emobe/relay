import { MAX_SPEED, MIN_SPEED } from "@relay/sim/clock";
import { sql } from "drizzle-orm";
import { check, integer, pgTable } from "drizzle-orm/pg-core";
import { at, createdAt, updatedAt } from "./columns.ts";
import { orgId } from "./org-id.ts";

// Each organisation's simulated clock (ADR 0005, G1 and C1). The row is also
// the catch-up's guard: advancing an org locks it for the length of the
// transaction, so two advances never run at once.
export const simClock = pgTable(
  "sim_clock",
  {
    orgId: orgId().primaryKey(),
    // Simulated now = anchor_sim_at + (wall now - anchor_wall_at) x speed.
    anchorSimAt: at("anchor_sim_at").notNull(),
    anchorWallAt: at("anchor_wall_at").notNull(),
    speed: integer("speed").default(MIN_SPEED).notNull(),
    // The simulated time the org was last advanced to, and the wall time it
    // happened. Null until the first advance.
    advancedTo: at("advanced_to"),
    advancedAt: at("advanced_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "sim_clock_speed_check",
      sql`${table.speed} between ${sql.raw(String(MIN_SPEED))} and ${sql.raw(String(MAX_SPEED))}`,
    ),
  ],
);
