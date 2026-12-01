import { TransactionRollbackError } from "drizzle-orm";
import { createDb, type Db, type Tx } from "../client.ts";
import { env } from "../env.ts";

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
