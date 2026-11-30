import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { testDb, withRollback } from "./index.ts";

async function tableExists(name: string) {
  const rows = await testDb.db.execute<{ found: string | null }>(
    sql`select to_regclass(${name})::text as found`,
  );
  return rows[0]?.found !== null;
}

describe("withRollback", () => {
  test("leaves nothing behind", async () => {
    await withRollback(async (tx) => {
      await tx.execute(sql`create table rollback_probe (id int primary key)`);
      await tx.execute(sql`insert into rollback_probe values (1)`);
      const rows = await tx.execute(sql`select id from rollback_probe`);
      expect(rows).toHaveLength(1);
    });
    expect(await tableExists("rollback_probe")).toBe(false);
  });

  test("passes on an error from the test and still rolls back", async () => {
    const error = await withRollback(async (tx) => {
      await tx.execute(sql`create table rollback_probe (id int primary key)`);
      throw new Error("assertion failed");
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("assertion failed");
    expect(await tableExists("rollback_probe")).toBe(false);
  });
});
