# Next

State: ready
Item: 4.2 Pure simulation core.
Branch: none
Stacking: off

## Where to resume

1. ADR 0005 (Simulation design) is Accepted (owner, 2026-12-08), so 4.1 is done.
2. 4.2 (pure simulation core) is next. ADR 0005's "The model" section is its spec: the van's day from plan, pace and dwell; outcomes keyed on the reference; the fake name and signature helpers move from packages/db's seed into packages/sim, which gains `@relay/shared` as a workspace dependency.
3. 4.7 (pending ADR 0005) was added: the seed takes past outcomes from the core, seeds today and tomorrow, and writes the org's clock. 4.4 adds the `sim_clock` table; 4.6 moves job changes to per-org channels with a tenant isolation test for `/events`.
4. 3.6's hosted checks are done (owner, 2026-12-08). Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
5. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings).
6. Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; PRODUCT.md's "a working day in progress" wording is the owner's call; optional README line that CI runs the Gate and builds the images on every PR.
