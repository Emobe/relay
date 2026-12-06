# Next

State: ready
Item: 3.4 Deploy the web app with the rewrite pointing at the hosted API. Confirm sign-in works on the live URL.
Branch: none
Stacking: off

## Where to resume

1. 3.3 is approved and recorded on its own PR (#25), before its first run. Merge it first, then check the first Release run (STATUS.md Not tested): GHCR push, migrations on Neon, Render deploy of the merge SHA, `/api/health` showing it, and the demo button no longer answering 500 hosted.
2. If the GHCR push is refused, add `Emobe/relay` with Write under the `relay-api` package's Manage Actions access and re-run the Release job.
3. 3.4 per ADR 0004: Vercel builds with Bun (`bunVersion: "1.4.x"`, `bun run --bun next build`), functions in `fra1`, `API_ORIGIN` at build time (already declared in `turbo.json`).
4. ADR 0004 adds the web deploy to the end of `release.yml` through `VERCEL_DEPLOY_HOOK`, only if 3.4 confirms a deploy hook still deploys with automatic Git deploys off; otherwise Vercel's Git integration stays, and web changes must work with the previous API.
5. 3.4 also picks the forwarded-for header the hosted chain (Vercel then Render) sets, so the per-IP rate limit cannot be dodged (STATUS.md Findings).
6. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, run the Gate in an `oven/bun:1.4.5` container (port 5432 and Windows path findings in STATUS.md).
7. Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; optional README line that CI runs the Gate and builds the images on every PR.
