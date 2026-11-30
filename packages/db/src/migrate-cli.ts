import { createDb } from "./client.ts";
import { env } from "./env.ts";
import { runMigrations } from "./migrate.ts";

const { db, close } = createDb(env.DATABASE_URL);
try {
  await runMigrations(db);
  console.log("Migrations applied.");
} finally {
  await close();
}
