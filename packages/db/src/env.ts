import { loadEnv } from "@relay/shared/env";
import { z } from "zod";

export const env = loadEnv(
  z.object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  }),
);
