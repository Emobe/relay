import { TransactionRollbackError } from "drizzle-orm";
import { createDb, type Db, type Tx } from "../client.ts";
import { env } from "../env.ts";
import type { OrgId } from "../org-scope.ts";

export type { Tx };

// One connection pool for every test file in a run. Closed by setup.ts.
export const testDb = createDb(env.DATABASE_URL);

// Runs fn inside a transaction that is always rolled back, so a test leaves
// nothing behind. An error thrown by fn still fails the test.
export async function withRollback(fn: (tx: Tx) => Promise<void>, db: Db = testDb.db) {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
}

// A made-up org id for tests that never touch the database.
export const fakeOrgId = (id: string) => id as OrgId;

export * from "./errors.ts";
export * from "./fleet.ts";
export * from "./jobs.ts";
export * from "./orgs.ts";
