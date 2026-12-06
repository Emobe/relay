import { loadEnv } from "@relay/shared/env";
import { z } from "zod";
import { betterAuthSecret, databaseUrl } from "./env-fields.ts";

const schema = z.object({
  DATABASE_URL: databaseUrl,
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  // The browser's origin (scheme, host and port, no path): Better Auth's base
  // URL and the only origin allowed to send unsafe requests (ADR 0003).
  WEB_ORIGIN: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
  BETTER_AUTH_SECRET: betterAuthSecret,
  // The commit the image was built from, baked in by its Dockerfile (ADR 0004).
  RELEASE: z.string().min(1).default("dev"),
});

export type ApiEnv = z.output<typeof schema>;

export const env = loadEnv(schema);
