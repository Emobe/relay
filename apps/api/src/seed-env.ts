import { loadEnv } from "@relay/shared/env";
import { z } from "zod";
import { betterAuthSecret, databaseUrl } from "./env-fields.ts";

// The seed needs the database and the secret the demo password comes from,
// nothing else, so the nightly reset passes no placeholders (ADR 0004).
const schema = z.object({
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: betterAuthSecret,
});

export const seedEnv = loadEnv(schema);
