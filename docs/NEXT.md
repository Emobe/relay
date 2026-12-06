# Next

State: ready
Item: 3.2 (you) Create the host accounts without a card and add the secrets to GitHub and the hosts.
Branch: none
Stacking: off

## Where to resume

1. 3.1a is approved on `step/3.1a-hosted-image`; the owner commits, opens the PR and merges it.
2. 3.2 is the owner's: create the Render (one free web service and one free Key Value, `noeviction`, Frankfurt), Neon (Free, Frankfurt, PostGIS) and Vercel (Hobby) accounts without a card, and add the secrets and settings ADR 0004 lists to Render, GitHub (a `production` environment) and Vercel. Confirm no step asks for a card, and which regions you got.
3. Render's Docker Command for the API service is `bun src/hosted.ts`; the image's default (`bun src/index.ts`) runs no worker.
4. Locally, port 5432 is held by a native Postgres and the `relay_pgdata` volume will not start under PG 18 (STATUS.md Findings). Free the port and wipe or move the volume before the next local run.
5. ADR 0001 still reads plain Accepted; marking it superseded in part (the Redis host) is the owner's edit.
6. The other 11 routes are yours to draw at the end, before 9.4, in `packages/sim/data/routes.geojson`.
7. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
