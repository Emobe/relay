# Next

State: ready
Item: 3.3 Release workflow: build and push images, run migrations, deploy the API, wait for readiness.
Branch: none
Stacking: off

## Where to resume

1. 3.2 is approved and merged (PR #23). This record of it is on `step/3.2-record`; the owner merges it before 3.3.
2. 3.3 adds `.github/workflows/release.yml` per ADR 0004 (Release): on a push to master after CI passes, `concurrency: release`, build and push `ghcr.io/emobe/relay-api:<sha>` with `packages: write`, run `bun src/migrate-cli.ts` in packages/db from that image against `DATABASE_URL_DIRECT`, call the Render deploy hook with `imgURL`, then poll `API_URL` until `/health` reports the new release and `/ready` is ok (10 minutes at most).
3. Use the secret names as set in the `production` environment: `API_URL` (a secret, not a variable), `RELAY_DEPLOY_HOOK` for Render and `VERCEL_DEPLOY_HOOK` for Vercel (STATUS.md Findings).
4. The GHCR package is not linked to the repo. Add the `org.opencontainers.image.source` label and check the first push from Actions succeeds; if it is refused, the owner links the package to `Emobe/relay` with Write access.
5. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. The web deploy step and sign-in on the live URL are 3.4.
6. Locally, port 5432 is held by a native Postgres and the `relay_pgdata` volume will not start under PG 18 (STATUS.md Findings). The 3.2 Gate ran in an `oven/bun:1.4.5` container with a throwaway PostGIS on the Compose network.
7. ADR 0001 still reads plain Accepted; marking it superseded in part (the Redis host) is the owner's edit.
8. The other 11 routes are yours to draw at the end, before 9.4, in `packages/sim/data/routes.geojson`.
9. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
