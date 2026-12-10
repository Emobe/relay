# Next

State: ready
Item: 5.1 List jobs: filter by status, driver, date and search text, cursor pagination.
Branch: none
Stacking: off

## Where to resume

1. 4.7 (seed from the core) is approved and merged (owner, 2026-12-10, PR #35). Phase 4 is complete. Cut 5.1's branch from master.
2. 5.1 is the first org-scoped endpoint that reads simulation data. It mounts the hosted catch-up (`apps/api/src/catch-up.ts`, ADR 0005 Hosted catch-up) before its handler, takes "today" from the org's clock (`orgNow`, ADR 0005 C1), not `new Date()`, and ships the tenant isolation test (`twoOrgs`, `expectTenantIsolated`). Responses carry no org_id or internal fields (invariant 8). The seed now also has tomorrow's jobs, so a date filter has two open days to show.
3. Hosted check for 4.5 (STATUS.md Not tested): the first catch-up's duration after a night asleep from Render's logs, and the duplicate event query on Neon. Since 4.7 the nightly reset also writes the clock and tomorrow's jobs.
4. Open owner call: the slow van pace (STATUS.md Findings). At ADR 0005's 1.25 to 1.5 a slow van ends 83 to 195 minutes late; `SLOW_PACE` in `packages/sim/src/van-day.ts` can be tuned without a new ADR. It now shapes the seeded history too.
5. Not run for 4.6: the Compose app profile, because the native Postgres holds 5432. The migrate script fails natively on Windows (STATUS.md Findings); run it from a container until it is fixed.
6. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
7. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings). Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
