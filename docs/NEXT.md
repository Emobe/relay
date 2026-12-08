# Next

State: ready
Item: 4.1 (ADR first) Simulation design.
Branch: none
Stacking: off

## Where to resume

1. 3.6 is approved and merged (PR #28). Its hosted checks are still open (STATUS.md Not tested): the Release run for the merge ends with "Tag the image as released" and GHCR shows `relay-api:released`; run Nightly by hand from the Actions tab; the demo button works on the live URL afterwards; the 03:17 schedule fires the next night.
2. Still open from 3.3 to 3.5: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), whether the release's "Deploy the web app" step builds master on Vercel, and timing the waking screen after Render has slept 15+ minutes.
3. 4.1 is marked (ADR first): run /adr 4.1 for the simulation design (stop scheduling, deterministic outcomes and delays, hosted catch-up on request and its guard against two requests, the local worker runner, the speed setting). The seed's stop schedule and past outcomes are stand-ins that follow whatever 4.1 decides (STATUS.md Findings).
4. Delivery windows are not tied to clock hours (owner, 2026-12-02); 4.1 decides how night visits look busy. PRODUCT.md's "a working day in progress" wording is the owner's call.
5. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, the native Postgres keeps port 5432: run the Gate in an `oven/bun:1.4.5` container, and for browser checks use a PostGIS container on 5433 with `DATABASE_URL` set in the shell (STATUS.md Findings).
6. Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; optional README line that CI runs the Gate and builds the images on every PR.
