# Next

State: ready
Item: 4.5 Hosted catch-up: the API advances the org to now on request, at most once every 30 seconds, guarded against two requests at once.
Branch: step/4.5-hosted-catch-up
Stacking: off

## Where to resume

1. 4.4 (advanceOrg) is approved and merged (owner, 2026-12-09, PR #32).
2. 4.5 is next, on step/4.5-hosted-catch-up: a catch-up middleware in apps/api per ADR 0005 (Hosted catch-up), calling `advanceOrg` with `minIntervalMs: 30000`, an in-process map that skips the database within 30 seconds and shares one advance between simultaneous requests, logging and serving stored data if it fails. No route reads simulation data yet, so it is mounted on `GET /me`, which the web app calls on every load (PRODUCT.md: "when anyone loads the app"); 5.1, 5.2, 6.1, 7.1 and 8.1 add it as they are built. After merge, measure the first hosted catch-up after a night asleep from Render's logs.
3. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR.
4. After 4.5: 4.6 moves job changes to per-org channels with a tenant isolation test for `/events`, and 4.7 (pending ADR 0005, now Accepted) moves the seed's past outcomes onto the core and seeds today and tomorrow.
5. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
6. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
