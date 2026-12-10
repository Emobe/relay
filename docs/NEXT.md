# Next

State: ready
Item: 4.6 Local runner: the worker advances the simulation every few seconds, at the configured speed, and publishes changes over the realtime channel.
Branch: none
Stacking: off

## Where to resume

1. 4.5 (hosted catch-up) is approved (owner, 2026-12-09, PR #33). Merge PR #33 before cutting 4.6's branch from master.
2. 4.6 is next: per ADR 0005 (Local runner), a 3 second timer in apps/worker advances every org that has a clock with `minIntervalMs: 0`; `SIM_SPEED` (integer 1 to 60, default 1) is validated by the env loader and re-anchors a clock whose speed differs at its current simulated time; changes are published per org on `relay:org:<orgId>` as `{ event: "jobs", data: { simulatedAt, jobs: [{ id, status }] } }`; the API subscribes to `relay:org:*` and sends each message only to that org's `/events` streams, with a tenant isolation test. The hosted entry gets no runner.
3. Hosted check for 4.5 after the merge's release (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR.
5. After 4.6: 4.7 (pending ADR 0005, now Accepted) moves the seed's past outcomes onto the core and seeds today and tomorrow.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
