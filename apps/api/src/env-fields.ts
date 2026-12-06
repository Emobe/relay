import { z } from "zod";

// Rules shared by the API's and the seed's environment schemas.

export const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

// Signs Better Auth's cookies and tokens, and derives the demo password. At
// least 32 characters.
export const betterAuthSecret = z.string().min(32);
