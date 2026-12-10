# Next

State: ready
Item: 5.2 Get one job with its events and proof of delivery.
Branch: none
Stacking: off

## Where to resume

1. 5.1 (list jobs) is approved (owner, 2026-12-10, PR #36). Merge PR #36 before cutting 5.2's branch from master.
2. 5.2 adds `GET /jobs/{id}` beside 5.1's route in `apps/api/src/jobs.ts`: mount the session check and the hosted catch-up on `/jobs/*` (5.1 mounts them on `/jobs` only), return the job with its events in order (time, type, actor, failure reason, and the dispatcher's name for a dispatcher event, never a user id) and proof of delivery when present. Another org's job and an unknown id get the same 404 (`expectTenantIsolated`). Whether the tracking token or link belongs in the response is a call to make against PRODUCT.md and invariant 8.
3. Hosted check for 4.5 (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon. Since 4.7 the nightly reset also writes the clock and tomorrow's jobs.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR. It now shapes the seeded history too.
5. Not run for 4.6: the Compose app profile, because the native Postgres holds 5432. The migrate script fails natively on Windows (STATUS.md Findings); run it from a container until it is fixed.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
