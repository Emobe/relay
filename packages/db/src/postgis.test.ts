import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { withRollback } from "./testing/index.ts";

describe("PostGIS", () => {
  test("is installed at 3.6", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.execute<{ version: string }>(
        sql`select extversion as version from pg_extension where extname = 'postgis'`,
      );
      expect(rows[0]?.version).toStartWith("3.6");
    });
  });

  test("measures distance in metres between two points in Leeds", async () => {
    await withRollback(async (tx) => {
      // Leeds railway station to Roundhay Park, about 5 km apart.
      const rows = await tx.execute<{ metres: number }>(sql`
        select ST_Distance(
          ST_SetSRID(ST_MakePoint(-1.5475, 53.7952), 4326)::geography,
          ST_SetSRID(ST_MakePoint(-1.4993, 53.8360), 4326)::geography
        )::float8 as metres
      `);
      const metres = rows[0]?.metres ?? 0;
      expect(metres).toBeGreaterThan(5000);
      expect(metres).toBeLessThan(6000);
    });
  });

  test("the migration that enables it is recorded", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.execute<{ count: number }>(
        sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
      );
      expect(rows[0]?.count).toBe(1);
    });
  });
});
