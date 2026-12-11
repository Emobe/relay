# Next

State: ready
Item: 5.6 Suggested drivers: 3 nearest available, using PostGIS.
Branch: none
Stacking: off

## Where to resume

1. 5.5 (new orders) is approved (owner, 2026-12-11, PR #40). Merge PR #40 before cutting 5.6's branch from master; the release applies migration 0009 on Neon. From 5.3: run Nightly by hand after a release (or wait for 03:17) so the hosted demo gets the seed's new spacing; until then almost every hosted assign is refused.
2. 5.6 reads the fleet and jobs only: `job.location` and `depot.location` are `geometry(Point,4326)` (`packages/db/src/schema/columns.ts`), and `nextStopAt` in `packages/sim/src/schedule.ts` already says whether a van has time left (`no_time_left`). To settle in the plan: what "available" means (on shift for the job's day, time left before the drive back, and whether the job's window counts, see STATUS.md Findings on assigning ignoring windows); what "nearest" measures from (the van's position now from `positionAt`, its last planned stop, or the depot); whether it is a new endpoint on the job (`GET /jobs/{id}/suggested-drivers`) with a tenancy 404 test; and geography versus geometry distance. Open owner call, before 5.8: the short undo on a van already on shift (STATUS.md Findings).
3. Hosted check for 4.5 (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon. Since 4.7 the nightly reset also writes the clock and tomorrow's jobs.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ended 83 to 195 minutes late before 5.3 changed the spacing; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR. It now shapes the seeded history too.
5. Not run for 4.6: the Compose app profile, because the native Postgres holds 5432. The migrate script fails natively on Windows (STATUS.md Findings); run it from a container until it is fixed.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
