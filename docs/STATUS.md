# Status

Facts only. /audit rewrites this file; /step adds to Done after the owner approves.

## Done

- 0.2 Review ADR 0001, install Docker, check Bun, create the repo.
- 0.3 Monorepo scaffold.
- 0.4 Environment loader.
- 0.5 Local infrastructure.
- 0.6 Database package.
- 0.7 API.
- 0.8 Web shell.
- 0.9 Worker and queue.
- 0.10 Realtime.
- 0.11 Blank map, including the worker URL fix.
- 0.12 Dockerfiles and full-stack Compose profile.
- 0.13 CI.
- 0.14 Decision notes and README run instructions.
- 1.1 Auth and tenancy: ADR 0003 Accepted.
- 1.2 Auth in the API.
- 1.3 Web sign-up and sign-in pages, signed-in layout, sign-out, redirect when signed out.
- 1.4 Org-scoped data access helper and the tenant isolation test pattern.
- 1.5 Role checks on the server (admin, dispatcher) with tests.
- 1.6 One role: everyone who signs in is a dispatcher.

## Works

- Bun workspaces with Turborepo: `bun install --frozen-lockfile` and `bun run check` (format, lint, typecheck, test, build) pass from the root.
- The shared ESLint config in packages/config rejects `any` in every workspace, and a bun test proves it.
- Prettier check fails on badly formatted files. CLAUDE.md and docs/ are excluded on purpose.
- `.env` is gitignored; `.env.example` holds local defaults only.
- Environment loader in packages/shared (`@relay/shared/env`): apps/api and apps/worker validate DATABASE_URL and REDIS_URL at startup and exit 1 with one line per invalid variable, never echoing values. Owner checked a missing environment, a wrong URL scheme and the .env.example defaults.
- Docker Compose (`compose.yaml`) runs postgis/postgis:18-3.6 (PG 18.6, PostGIS 3.6.4) and redis:8.12.0-alpine, both healthy via healthchecks and bound to 127.0.0.1. Postgres data persists in the `pgdata` volume; Redis does not persist and uses noeviction. The .env.example URLs connect from the host. Owner checked.
- Database package (`@relay/db`): Drizzle ORM 0.45.4 on postgres.js 4.2.0, `createDb(url)`, `runMigrations(db)` and `bun run db:migrate`. The first migration runs CREATE EXTENSION IF NOT EXISTS postgis; migrating twice changes nothing. `withRollback` runs each test in a rolled-back transaction, and tests confirm PostGIS 3.6 against the Compose Postgres. A missing database fails the tests with ECONNREFUSED, and a bad DATABASE_URL makes migrate exit 1 without echoing the value. Owner checked.
- API (`@relay/api`): Hono with @hono/zod-openapi on `Bun.serve`, port from `PORT` (default 4000). `GET /health` is liveness and touches nothing. `GET /ready` checks Postgres (`select 1`) and Redis (ping) with a 2s timeout each, returning 200 or 503 with each check up or down and never error text. `/openapi.json` serves OpenAPI 3.1 generated from the route schemas and `/docs` serves Scalar. Readiness recovers when Redis or Postgres comes back without a restart, and SIGINT/SIGTERM exits cleanly. `bun --filter @relay/api dev` runs it. Owner checked.
- Web shell (`@relay/web`): Next.js 16.4.6 on Bun with Tailwind 4.3.5 through `@tailwindcss/turbopack`, shadcn/ui (Radix, style radix-nova) and TanStack Query 5.108.4, per ADR 0002. A sidebar links to the six operations screens and Status; Tracking is a public placeholder without the sidebar (Sign-in became real in 1.3). Each placeholder names the roadmap item that builds it, and `/` redirects to `/status`. `/api/*` is rewritten to `API_ORIGIN` (default http://localhost:4000, fixed at build time). The status page polls `/api/ready` every 5 seconds and shows API, Postgres and Redis up or down, with Postgres and Redis unknown when the API is unreachable. `bun --filter @relay/web dev` and `start` (standalone `server.js` on Bun) serve on port 3100. Owner checked.
- Worker and queue (`@relay/worker`, `@relay/shared/queue`): BullMQ 6.7.10 with ioredis 6.1.0 per ADR 0001, on one `system` queue. `POST /ping` enqueues a ping (202, or 503 `queue_unavailable` within 2s while Redis is down) and `GET /ping/{id}` returns id, state (waiting, active, completed, failed), enqueuedAt and finishedAt, 404 once unknown or expired, 400 for a non-uuid id. Job ids are random uuids and pings expire after an hour. The worker logs each job, keeps reconnecting while Redis is down and stops cleanly on SIGINT/SIGTERM; `bun --filter @relay/worker dev` runs it and `bun run dev` starts it with the rest. The status page's Queue section sends a ping and shows it completed with the round-trip time, "no worker picked it up" after 10s without a worker, and "Queue unavailable" while Redis is down. A round-trip test runs the real worker against the Compose Redis on a throwaway queue. Owner checked.
- Realtime (`@relay/shared/realtime`, `apps/worker/src/heartbeat.ts`, `apps/api/src/realtime.ts`, `apps/api/src/events.ts`): Server-Sent Events from Redis pub/sub per ADR 0001. The worker publishes `{ event: "heartbeat", data: { sentAt } }` to the `relay:system` channel every 3s. The API holds one ioredis subscriber per process, drops any message that fails the Zod schema, and fans the rest out to every client of `GET /events` (`text/event-stream`, documented in OpenAPI). Each stream opens with `retry: 3000`, sends a `: keep-alive` comment every 5s, and sets `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`; only `sentAt` leaves the API. The status page's Realtime section listens on `/api/events` and shows connecting, live with seconds since the last heartbeat, latency and count, "No heartbeat for N s: is the worker running?" after 10s, and "Connection lost: reconnecting" while the API is down, reopening the stream itself when the browser gives up. Events arrive one at a time through the rewrite under `next dev` and the standalone server, heartbeats resume after a Redis restart without restarting anything, and the API exits cleanly on SIGINT with streams open. Tests cover the frame format, keep-alive, unsubscribe on disconnect, and a real worker-to-API round trip on a throwaway channel against the Compose Redis. Owner checked.
- Blank map (`apps/web/components/map/base-map.tsx`, `/map`): maplibre-gl 6.20.0 per ADR 0001 with OpenFreeMap's Liberty style, no key. `BaseMap` is the only place the map library is used; it centres on Leeds at zoom 12, adds the navigation control and keeps MapLibre's default attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap). The /map page loads it client-only through `next/dynamic` with `ssr: false` and fills the content area; 6.2 adds the vans on top. The maplibre CSS survives the Turbopack Tailwind loader under `next dev` and the standalone server. `BaseMap` sets MapLibre's worker URL to the worker asset Turbopack emits, and tiles render under `next dev`, the standalone server and the Docker image. Owner checked.
- Docker (`apps/api/Dockerfile`, `apps/worker/Dockerfile`, `apps/web/Dockerfile`, `.dockerignore`, `compose.yaml`): one linux/amd64 image per deployable app, each a build stage on `oven/bun:1.4.5` and a runtime on `oven/bun:1.4.5-slim` running as `bun`. The api and worker images install only their own workspace's production dependencies (`bun install --frozen-lockfile --production --filter`) and run the TypeScript sources directly; the web image runs the standalone `server.js` on Bun on port 3100 with `API_ORIGIN` as a build argument (`http://api:4000` in Compose). `.dockerignore` keeps every `.env` except `.env.example`, `node_modules`, build output, `.git`, `.claude` and docs out of the build context. The `app` Compose profile adds `migrate` (one-shot from the api image), `api` (healthcheck on `/health`), `worker` and `web` (healthcheck on `/status`, after the api is healthy), with the `.env.example` defaults pointed at the `postgres` and `redis` service names; plain `docker compose up -d --wait` still starts only Postgres and Redis. `docker compose --profile app up -d --wait --build` brings it up with the status page all green (API, Postgres, Redis, queue ping, realtime heartbeat), the worker can be stopped and started with the status page following, and `down` stops in about a second. No `.env` is in the images. Owner checked.
- CI (`.github/workflows/ci.yml`): GitHub Actions on pull requests to master and pushes to master, read-only token, no secrets, actions pinned to commit SHAs. The `check` job sets up Bun 1.4.5 from `packageManager`, then runs install with --frozen-lockfile, format:check, lint, typecheck, tests against the Compose Postgres and Redis (`docker compose up -d --wait postgres redis`) and build. The `docker` job builds the api, worker and web images for linux/amd64 without pushing. Owner checked.
- Decision note and run instructions: docs/decisions/next-on-bun.md records where Next.js runs on Bun, what was tested, how to tell Bun from Next.js when something breaks (the standalone build served `/status` on Node 25.3.0), and the order and changes for switching web, API or worker to Node behind an ADR. The README's run instructions (install, Compose, migrate, `bun run dev`, the whole stack in Docker, checks) were followed by the owner. Owner checked.
- Auth in the API (`apps/api/src/auth`, `apps/api/src/origin.ts`, `apps/api/src/rate-limit.ts`, `packages/db/src/schema/auth.ts`, `packages/db/src/members.ts`), per ADR 0003: Better Auth 1.7.29 with @better-auth/drizzle-adapter 1.7.29 as a library behind our own routes, its handler not mounted. Migration `0001_auth` adds user, session, account, verification, organization, member and invitation with uuid ids, timestamptz, `org_id` columns, one membership per user and a check on the role (the one value `dispatcher` since 0002). `POST /auth/sign-up` (201) creates the user, a new organisation and the user's membership and signs them in; `POST /auth/sign-in` (200, 401 `invalid_credentials`), `POST /auth/sign-out` (204, clears the cookie) and `GET /me` (200, 401 `unauthenticated`) are in the OpenAPI spec. Responses carry only name, email and organisation name, no ids or token. The session cookie `relay.session_token` is HttpOnly and SameSite=Lax, database sessions with the cookie cache off. A duplicate email is 409 `email_taken`, invalid fields are 400 `invalid_request` with the field names, and any unsafe request whose Origin is not `WEB_ORIGIN` is 403 `forbidden_origin`. In-memory limits: sign-in 5 per email and 20 per IP per minute, sign-up 5 per IP per hour, 429 with Retry-After. `GET /events` now needs a session. New API variables `WEB_ORIGIN` and `BETTER_AUTH_SECRET` (local-only values in `.env.example` and `compose.yaml`). Integration tests run against the Compose Postgres, including a forced membership failure that leaves no user or organisation behind. Owner checked.
- Web auth (`apps/web/app/sign-in`, `apps/web/app/sign-up`, `apps/web/components/auth-gate.tsx`, `apps/web/components/user-menu.tsx`, `apps/web/lib/api.ts`, `apps/web/lib/session.ts`), per ADR 0003's Web section: `/sign-up` and `/sign-in` are public pages without the sidebar that call `POST /api/auth/sign-up` and `/api/auth/sign-in` through the rewrite with TanStack Query; there is no Better Auth client, route handler, server action or `proxy.ts` in apps/web. `AuthGate` wraps the signed-in layout and asks `GET /api/me`: signed out sends the browser to `/sign-in?next=<path>`, and `safeNext` keeps next to a path on this site (not `//host`, `/\host`, a scheme, stripped tabs or newlines, or the auth pages). Signed in, `/sign-in` goes on to next and `/sign-up` to `/`. Each API error has its own message (400 with the fields highlighted, 401, 409 with the email highlighted, 429 with the Retry-After seconds, 403, and the rewrite's 500 while the API is down). The header shows the organisation name and the sidebar footer the user's name and email with Sign out; Sign in is no longer in the sidebar. While the API is unreachable the screens stay up with a "Cannot reach the API" banner and the session check retries every 5 seconds, so the status page still shows the API down; when the API is back a signed-out browser goes to sign-in. Signed in, the status page's Realtime section is live again. apps/web has shadcn Label and Card (no new packages) and runs bun tests for error reading, `isMe` and `safeNext`. Owner checked.
- Org scoping (`packages/db/src/org-scope.ts`, `packages/db/src/members.ts`, `apps/api/src/members.ts`, `apps/api/src/tenancy-testing.ts`), per ADR 0003 Option S1: `OrgId` is a branded type that only the membership lookup and the test helpers make, so a raw id from a request cannot reach org-scoped data access, and `inOrg` is the where clause every org-scoped query uses. `GET /members` and `GET /members/{id}` are the first org-scoped endpoints, with the organisation taken from the session only; another organisation's member is a 404 with the same body as an unknown id, and responses carry no org or user id. `twoOrgs` and `expectTenantIsolated` are the tenant isolation check every org-scoped endpoint's tests run. Integration tests run against the Compose Postgres. Merged by the owner (PR #11).
- One role (`packages/shared/src/auth.ts`, `packages/db/drizzle/0002_one_role.sql`, `apps/api/src/auth/auth.ts`), per PRODUCT.md: everyone who signs in is a dispatcher. Migration `0002_one_role` sets every member to `dispatcher` and the checks on `member.role` and `invitation.role` allow only `MEMBER_ROLE` (`dispatcher`); Better Auth's organization plugin has that one role and `creatorRole: MEMBER_ROLE`. Nothing reads the role: 1.5's `requireRole`, `forbidden_role`, `setTestRole` and the role tests are gone, and `/me` and the member responses carry no role. `POST /ping` and `GET /ping/{id}` need only a session (401 in the OpenAPI spec, no 403). The status page always shows Send ping, the user menu shows name and email only, and sign-up no longer mentions admin. apps/web no longer depends on `@relay/shared`, and its Dockerfile no longer copies it. Tests: any signed-in user reaches the ping handlers, signed out gets 401, and the database refuses a role other than dispatcher. Owner checked.
- Seven workspaces per ADR 0001: apps/web, apps/api, apps/worker, packages/shared, packages/db, packages/sim, packages/config.

## Broken

Nothing yet.

## Not tested

Nothing yet.

## Missing

Everything in docs/ROADMAP.md from 1.6 on.

## Findings

- ADR 0001 is Accepted. Bun is 1.4.5, the pinned version. Docker 29.8.1, Compose 5.7.1 and Buildx 0.39.0 work.
- The repo is local only, with no GitHub remote. The owner is not publishing it yet. Pushing and PRs are skipped until there is a remote, and 0.13 (CI on GitHub Actions) needs one.
- The default branch is master, not main. The owner chose this. Step branches are cut from master.
- TypeScript is pinned to 6.0.3, not the latest 7.x, because typescript-eslint 8.74.0 supports only TypeScript below 6.1.
- The owner confirmed `typescript` and `@types/bun` are covered by PRODUCT.md (strict TypeScript, Bun everywhere) without their own ADR.
- PostGIS is pinned to 3.6 on PG 18 to match Neon, although 18-3.7 exists. The postgis/postgis image is amd64 only. From PG 18 its volume mounts at /var/lib/postgresql.
- postgres.js 4.x was released after drizzle-orm 0.45.4. A probe and the 0.6 tests show they work together (types, migrations, timestamptz, savepoints, rollback). postgres 3.4.10 is the fallback if v4 breaks something.
- `bun run test` needs the Compose stack running, and Turborepo never caches it, because the db tests depend on database state.
- The Drizzle schema is `packages/db/src/schema/index.ts`, which re-exports one file per area. Since 1.2 it holds the auth tables; the domain tables come in 2.2.
- `bun run build` builds the web app with standalone output and copies `.next/static` into `.next/standalone/apps/web/.next/`.
- The web app uses port 3100, not 3000, because port 3000 is taken on the owner's machine.
- `next build` needs `@types/node` to resolve from apps/web. Under Bun's isolated linker it is only a transitive dependency of `@types/bun`, so bunfig.toml hoists it with `publicHoistPattern` instead of adding a direct dependency.
- Generated shadcn files (`components/ui/**`, `hooks/use-mobile.ts`) have four lint rules off: consistent-type-definitions, no-confusing-void-expression, restrict-template-expressions and react-hooks/set-state-in-effect. They are not hand-fixed, so `shadcn add --overwrite` stays safe.
- `agentRules: false` in next.config.ts stops `next dev` writing an AGENTS.md. No Google Fonts: the system font stack keeps builds offline. `cacheComponents` and `partialPrefetching` are off.
- shadcn and tw-animate-css are devDependencies; the build passes that way. `lib/utils.ts` is generated and only re-exports `cn`; components import `cn` directly.
- The Prettier Tailwind plugin applies to `apps/web/**` only, set in packages/config/prettier.json.

- The API uses Bun's built-in RedisClient for the readiness ping, so no Redis dependency yet. A Node fallback would swap that one check to ioredis. With Redis stopped, `/ready` takes the full 2s timeout because Bun's client waits while reconnecting.
- API routes live at the root (`/health`, not `/api/health`); the 0.8 rewrite maps `/api/:path*` to the API's `/:path*`. The Scalar viewer loads the spec from the relative `./openapi.json` so it works behind the rewrite.
- BullMQ 6 loads ioredis as an optional peer, so apps/api and apps/worker list ioredis directly. `skipWaitingForReady` is not used: with `enableOfflineQueue: false` it fails BullMQ's start-up version check and the connection never recovers. A ping sent before the API has ever connected to Redis gets a 503 but may still be added once Redis comes up.
- `@relay/api` has `@relay/worker` as a devDependency, only so the round-trip test runs the real worker processor.
- The API now uses two Redis clients: Bun's RedisClient for the readiness ping and ioredis (through BullMQ) for the queue.
- `GET /events` needs a session since 1.2, but still carries only a timestamp on one system-wide channel. It must move to per-org channels; once job changes flow (4.6) it needs a tenant isolation test.
- For 3.1: the worker heartbeat publishes every 3s, about 864K commands in a 30-day month if it never sleeps, above Upstash's 500K free. The hosted heartbeat must be off or much slower; hosted realtime is polling anyway (6.4).
- `Bun.serve` closes a connection after 10s without data, so the API keep-alive must stay under 10s. `server.stop(true)` is needed on shutdown, because `stop()` waits for open event streams forever.
- The API now has three Redis connections (Bun's RedisClient for readiness, ioredis through BullMQ, an ioredis subscriber) and the worker two (BullMQ, heartbeat publisher).
- When the API is down the Next rewrite answers with an error page, not an event stream, so `EventSource` closes for good. The status page reopens it after 3s; backoff is 6.5.

- The api and worker images are 358 MB and 312 MB, the web image 347 MB; most of it is the Bun base image. The web build stage does a full install, because `next build` needs TypeScript and `@types/bun` from the root, which a workspace filter leaves out.
- The slim image has no curl, so Compose healthchecks call `fetch` through `bun -e`.
- The web container exits 143 on SIGTERM: the standalone Next server has no SIGTERM handler, but it stops at once. The api and worker exit 0.
- The `app` profile binds ports 4000 and 3100 like the dev servers, so the two cannot run at once.
- The web image's Tailwind CSS has one extra `.filter` utility that a local build lacks, most likely the word in a Dockerfile comment being scanned as a class. It has no visible effect.
- A browser for checks: Brave is installed (`brave`) and runs headless with a throwaway `--user-data-dir`, `--use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL and `--enable-logging=stderr` for console output.
- Headless Brave's `--screenshot` never writes a file on the /map page (the map keeps rendering). Screenshots and console output come from the DevTools protocol instead: `--remote-debugging-port` and `Page.captureScreenshot` from a small Bun script.
- Turbopack rewrites `import.meta.url` inside maplibre-gl to a non-http URL, so MapLibre's own worker lookup returns an empty string. `BaseMap` calls `setWorkerUrl` with `new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url)`, which Turbopack emits under /_next/static/media and serves as application/javascript. The worker file is self-contained, so nothing else needs to load beside it.
- /favicon.ico is a 404 on every page. There is no favicon yet.

- The repo now has a GitHub remote (origin, Emobe/relay) and step PRs are merged there. The earlier finding that it is local only is out of date.
- CI starts Postgres and Redis with Compose, not service containers, because service containers cannot pass Redis its no-persistence and noeviction flags.

- The per-IP rate limit is best effort until 3.4. Next's rewrite sets X-Forwarded-For only when the request has none (`base-server.js`), so behind it a client can send its own value and dodge the per-IP key. The per-email sign-in limit does not depend on it. 3.4 picks the header the hosted chain sets.
- Better Auth's `createOrganization` inserts the organisation and the membership separately, outside any transaction, after `signUpEmail` has already written the user. Sign-up is therefore not atomic: when the organisation or membership fails, `undoSignUp` deletes the organisation by its random slug and the user in one transaction. Better Auth's `runWithTransaction` would need `@better-auth/core` as a direct dependency, which no ADR covers.
- Hono's `csrf()` skips `application/json` requests, so ADR 0003's plan to use it would leave the JSON auth routes unchecked. `requireWebOrigin` in apps/api checks Origin on every unsafe request instead; a request with no Origin (curl, server to server) is allowed.
- ADR 0003 names two roles (`admin`, `dispatcher`, `creatorRole: "admin"`). The owner dropped them on 2026-12-02 (PRODUCT.md): there is one role, `dispatcher`, and ADR 0003 is left as the record of the earlier decision.
- Because `/events` needs a session, the status page's Realtime section shows "reconnecting" until the browser is signed in. Since 1.3 the status page is behind sign-in, so that is only seen while the API is down.
- The PostGIS migration test now checks that the first journal entry is `0000_enable_postgis` and that the ledger holds every journal entry, instead of exactly one migration.

- The web session check is one TanStack query (`["me"]`) that answers null when signed out, so a 401 is not an error. `AuthGate` shows its loading screen only until the first answer (`errorUpdateCount`), and the query has `retryOnMount: false`: a refetch of a query with no data resets its status to pending, which otherwise unmounted the screens and mounted them again in a loop while the API was down. Sign-out sets the query to null and removes the others instead of `queryClient.clear()`, which would cut `AuthGate` off from it.
- After sign-out the browser lands on `/sign-in?next=<the page it was on>`, because `AuthGate` does the redirect.
- Since 1.6 the web app imports no workspace package, so its image's build stage copies none. The Gate's `bun run build` runs on the host, where every workspace exists, so a workspace missing from a Dockerfile's COPY lines only fails the image build (CI's docker job, or `docker buildx build`). Any workspace a deployable app starts importing needs a COPY line in that app's Dockerfile.
- Pings are system jobs on one queue, not business records, so the ping routes need a session but are not org-scoped. There is no member management and no invitations.
- Better Auth 1.7.29 checks at startup that every table its plugins declare exists, so the `invitation` table stays, empty and unused. Dropping it would need `advanced.database.validateSchema: false`, which turns that check off for every auth table.
- React 19.3's types deprecate `FormEvent`; form handlers use `SubmitEvent`.
- A signed-in screen that loses the API keeps its stale session until something refetches it (a reload or window focus); then the banner shows.
- Testing a branch with `bun run dev` needs the Compose `app` profile stopped, or rebuilt with `--build`, because both use ports 3100 and 4000. `WEB_ORIGIN` must match the address in the browser, so http://127.0.0.1:3100 gets 403 `forbidden_origin`.
- Piping `bun run check` into `head` can kill the API tests partway and leave a committed test user (ana@example.test) in the local database, which makes the next run fail with 409. Write the output to a file instead.

## Needs your run

Nothing yet.
