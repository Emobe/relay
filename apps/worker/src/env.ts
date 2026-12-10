import { loadEnv } from "@relay/shared/env";
import { MAX_SPEED, MIN_SPEED } from "@relay/sim/clock";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // How fast the local simulation runs: 10 means a simulated hour every six
  // wall minutes (ADR 0005, Local runner).
  SIM_SPEED: z.coerce.number().int().min(MIN_SPEED).max(MAX_SPEED).default(MIN_SPEED),
});

export const env = loadEnv(schema);
