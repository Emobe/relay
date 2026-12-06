import { env } from "./env.ts";
import { exitOnSignal, startApi } from "./server.ts";

// The API alone. Locally and in Compose the worker runs as its own process.
const api = startApi(env);
console.log(`api listening on http://localhost:${String(api.port)}`);
exitOnSignal(api);
