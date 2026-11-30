import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "./client.ts";

const migrationsFolder = new URL("../drizzle", import.meta.url).pathname;

// Applies every migration not yet in the ledger. Running it again changes nothing.
export function runMigrations(db: Db): Promise<void> {
  return migrate(db, { migrationsFolder });
}
