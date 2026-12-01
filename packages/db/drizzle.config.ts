import { defineConfig } from "drizzle-kit";

// Used by `bun run generate` only. Migrations are applied by src/migrate.ts.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
});
