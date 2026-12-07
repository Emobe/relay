# Next

State: ready
Item: 3.6 Nightly workflow reseeding the demo org with today's date.
Branch: none
Stacking: off

## Where to resume

1. 3.5 is approved and recorded on its own branch (`step/3.5-wake-screen`). Merge it, then after its release let Render sleep for 15+ minutes and open the live URL to time the waking screen (STATUS.md Not tested).
2. Still open from 3.3 and 3.4: whether Render keeps the image a release deploys (Render's Events tab for `relay-api`), and whether the release's "Deploy the web app" step builds master on Vercel (STATUS.md Not tested). 3.6 reseeds from the released image, so it relies on the first.
3. 3.6 per ADR 0004 (N1): `.github/workflows/nightly.yml` on a schedule at about 03:17 Europe/London runs the seed with `docker run` from the last released API image against `DATABASE_URL_DIRECT`, with `BETTER_AUTH_SECRET`, then `VACUUM ANALYZE` on the reseeded tables. Runnable by hand too (rotating the secret needs it).
4. The seed already loads only `DATABASE_URL` and `BETTER_AUTH_SECRET` (3.1a). ADR 0004 says that when the demo account exists with another password, the reset deletes the demo organisation and its user and seeds again instead of failing; that is not built yet.
5. GitHub secret names are the owner's (`RELAY_DEPLOY_HOOK`, `VERCEL_DEPLOY_HOOK`, `API_URL` as a secret), not ADR 0004's (STATUS.md Findings).
6. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, run the Gate in an `oven/bun:1.4.5` container (port 5432 and Windows path findings in STATUS.md).
7. Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; optional README line that CI runs the Gate and builds the images on every PR.
