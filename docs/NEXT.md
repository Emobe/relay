# Next

State: ready
Item: 4.7 Seed from the core: past days' outcomes, times, failure reasons and proof come from the simulation core; today and tomorrow are seeded and left assigned; the seed writes the org's simulation clock at speed 1. Tests.
Branch: none
Stacking: off

## Where to resume

1. 4.6 (local runner) is approved (owner, 2026-12-10, PR #34). Merge PR #34 before cutting 4.7's branch from master.
2. 4.7 is next, per ADR 0005 (The seed): past days run each van's day to its end through the core and write its transitions, times, failure reasons and proof through `buildHistory`; today's and tomorrow's jobs are left assigned; the seed writes the org's clock (anchored now, speed 1), which also resets a clock a fast local run left ahead. The roadmap's "(pending ADR 0005)" marker can go, since ADR 0005 is Accepted.
3. Hosted check for 4.5 (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR.
5. Not run for 4.6: the Compose app profile, because the native Postgres holds 5432. The migrate script fails natively on Windows (STATUS.md Findings); run it from a container until it is fixed.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
