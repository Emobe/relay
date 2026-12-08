# Next

State: ready
Item: 4.3 positionAt in the same pure package.
Branch: none
Stacking: off

## Where to resume

1. 4.2 (pure simulation core) is approved (owner, 2026-12-08, PR #30). Merge PR #30 before cutting 4.3's branch from master.
2. 4.3 is next: `positionAt` in packages/sim, giving position and heading from a route and a time. ADR 0005's "What it returns" is its spec: it reads `vanDay`'s timeline, the van moving along its route between the points nearest its previous and next stops while travelling and waiting at a stop while it dwells. 4.2 left stop locations out of `PlannedStop`; 4.3 adds them, since it is the first item that needs them.
3. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR.
4. After 4.3: 4.4 adds `sim_clock` and `advanceOrg`, 4.6 moves job changes to per-org channels with a tenant isolation test for `/events`, and 4.7 (pending ADR 0005, now Accepted) moves the seed's past outcomes onto the core and seeds today and tomorrow.
5. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
6. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
