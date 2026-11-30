# Next

State: ready
Item: 0.7 API
Branch: none
Stacking: off

## Notes

0.6 is done (approved by the owner). Merge step/0.6-db-package into master before cutting step/0.7 from master. 0.7 uses hono, @hono/zod-openapi and @scalar/hono-api-reference, which ADR 0001 allows, plus a Redis client for the readiness check (ioredis is allowed; check whether Bun's built-in Redis client is the simpler choice without a new dependency). Readiness can use `createDb` from `@relay/db/client`. Tests need `docker compose up -d --wait`. The repo has no remote, so open no PR. Claude does not commit; the owner commits.
