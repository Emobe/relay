import { afterAll } from "bun:test";
import { runMigrations } from "../migrate.ts";
import { testDb } from "./index.ts";

// Preloaded by `bun test`: the database is migrated once before any test runs.
await runMigrations(testDb.db);

afterAll(() => testDb.close());
