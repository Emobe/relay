import { env } from "./env.ts";
import { exitOnSignal, startHosted } from "./server.ts";

// The hosted container's entry point: the API and the ping worker in one
// process (ADR 0004). Run it with `bun src/hosted.ts`.
const hosted = startHosted(env);
console.log(`api and worker listening on port ${String(hosted.port)}, release ${env.RELEASE}`);
exitOnSignal(hosted);
