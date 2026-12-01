import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.ts";

export function createDb(url: string) {
  // Server notices such as "already exists, skipping" are not errors; drop them.
  const client = postgres(url, { onnotice: () => undefined });
  const db = drizzle({ client, schema });
  return { db, close: () => client.end() };
}

export type Db = ReturnType<typeof createDb>["db"];

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// What data access takes: the pool, or a transaction (a test's rolled-back one).
export type Database = Db | Tx;
