import type { Principal } from "./auth/accounts.ts";

// What the Hono app carries per request. Bindings come from Bun.serve in
// index.ts; tests call app.request without them.
export interface AppEnv {
  Bindings: { ip?: string };
  Variables: { principal: Principal };
}
