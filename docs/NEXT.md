# Next

State: ready
Item: 5.7 Dispatch board: columns, today filter, search, jobs moving between columns as the simulation runs.
Branch: none
Stacking: off

## Where to resume

1. 5.6 (suggested drivers) is approved (owner, 2026-12-11, PR #42). Merge PR #42 before cutting 5.7's branch from master; it has no migration. From 5.3: run Nightly by hand after a release (or wait for 03:17) so the hosted demo gets the seed's new spacing; until then almost every hosted assign is refused.
2. 5.7 is the first real web screen: it replaces the placeholder at `apps/web/app/(app)/dispatch/page.tsx` and reads `GET /jobs?day=today` (with `search`), which returns at most 200 a page while a day has about 250 jobs. To settle in the plan: which column shows picked_up (PRODUCT.md's columns are unassigned, assigned, in transit, delivered, failed) and what happens to cancelled jobs; how the board updates (the `/events` `jobs` event reaches a browser only locally, and 6.4 owns the one hook that polls when hosted); and whether apps/web imports `@relay/shared`, which needs a COPY line in its Dockerfile (STATUS.md Findings). Open owner calls, before 5.8: the short undo on a van already on shift, and which item builds the "Suggest driver" button (STATUS.md Findings).
3. Hosted check for 4.5 (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon. Since 4.7 the nightly reset also writes the clock and tomorrow's jobs.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ended 83 to 195 minutes late before 5.3 changed the spacing; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR. It now shapes the seeded history too.
5. Not run for 4.6: the Compose app profile, because the native Postgres holds 5432. The migrate script fails natively on Windows (STATUS.md Findings); run it from a container until it is fixed.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
