# Next

State: ready
Item: 0.12 Dockerfiles and full-stack Compose profile
Branch: none
Stacking: off

## Where to resume

1. 0.11 is approved. The owner commits step/0.11-blank-map and merges it into master, then runs /next, then /step 0.12 (Docker: Opus, high effort).
2. 0.12 cuts step/0.12-docker from master: a Dockerfile per deployable app (api, worker, web) for linux/amd64 on the oven/bun image ADR 0001 allows, and a Compose profile that runs the whole stack alongside Postgres and Redis.
3. Web runs as the standalone `server.js` on Bun (invariant 7). API_ORIGIN is fixed at build time for the /api rewrite, so the web image needs it as a build argument pointing at the api service.
4. Done when the status page is all green against the Compose stack: API, Postgres, Redis, queue ping and realtime heartbeat. /map should still load tiles from OpenFreeMap.
5. No secrets in images or git (invariant 9); Compose reads the .env.example defaults.
