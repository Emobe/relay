import { loadEnv } from "@relay/shared/env";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  // The browser's origin (scheme, host and port, no path): Better Auth's base
  // URL and the only origin allowed to send unsafe requests (ADR 0003).
  WEB_ORIGIN: z.url({ protocol: /^https?$/ }).transform((url) => new URL(url).origin),
  // Signs Better Auth's cookies and tokens. At least 32 characters.
  BETTER_AUTH_SECRET: z.string().min(32),
});

export const env = loadEnv(schema);
