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

## Works

- Bun workspaces with Turborepo: `bun install --frozen-lockfile` and `bun run check` (format, lint, typecheck, test, build) pass from the root.
- The shared ESLint config in packages/config rejects `any` in every workspace, and a bun test proves it.
- Prettier check fails on badly formatted files. CLAUDE.md and docs/ are excluded on purpose.
- `.env` is gitignored; `.env.example` holds local defaults only.
- Environment loader in packages/shared (`@relay/shared/env`): apps/api and apps/worker validate DATABASE_URL and REDIS_URL at startup and exit 1 with one line per invalid variable, never echoing values. Owner checked a missing environment, a wrong URL scheme and the .env.example defaults.
- Docker Compose (`compose.yaml`) runs postgis/postgis:18-3.6 (PG 18.6, PostGIS 3.6.4) and redis:8.12.0-alpine, both healthy via healthchecks and bound to 127.0.0.1. Postgres data persists in the `pgdata` volume; Redis does not persist and uses noeviction. The .env.example URLs connect from the host. Owner checked.
- Database package (`@relay/db`): Drizzle ORM 0.45.4 on postgres.js 4.2.0, `createDb(url)`, `runMigrations(db)` and `bun run db:migrate`. The first migration runs CREATE EXTENSION IF NOT EXISTS postgis; migrating twice changes nothing. `withRollback` runs each test in a rolled-back transaction, and tests confirm PostGIS 3.6 against the Compose Postgres. A missing database fails the tests with ECONNREFUSED, and a bad DATABASE_URL makes migrate exit 1 without echoing the value. Owner checked.
- API (`@relay/api`): Hono with @hono/zod-openapi on `Bun.serve`, port from `PORT` (default 4000). `GET /health` is liveness and touches nothing. `GET /ready` checks Postgres (`select 1`) and Redis (ping) with a 2s timeout each, returning 200 or 503 with each check up or down and never error text. `/openapi.json` serves OpenAPI 3.1 generated from the route schemas and `/docs` serves Scalar. Readiness recovers when Redis or Postgres comes back without a restart, and SIGINT/SIGTERM exits cleanly. `bun --filter @relay/api dev` runs it. Owner checked.
- Web shell (`@relay/web`): Next.js 16.4.6 on Bun with Tailwind 4.3.5 through `@tailwindcss/turbopack`, shadcn/ui (Radix, style radix-nova) and TanStack Query 5.108.4, per ADR 0002. A sidebar links to the six operations screens and Status; Sign-in and Tracking are public placeholders without the sidebar. Each placeholder names the roadmap item that builds it, and `/` redirects to `/status`. `/api/*` is rewritten to `API_ORIGIN` (default http://localhost:4000, fixed at build time). The status page polls `/api/ready` every 5 seconds and shows API, Postgres and Redis up or down, with Postgres and Redis unknown when the API is unreachable. `bun --filter @relay/web dev` and `start` (standalone `server.js` on Bun) serve on port 3100. Owner checked.
- Worker and queue (`@relay/worker`, `@relay/shared/queue`): BullMQ 6.7.10 with ioredis 6.1.0 per ADR 0001, on one `system` queue. `POST /ping` enqueues a ping (202, or 503 `queue_unavailable` within 2s while Redis is down) and `GET /ping/{id}` returns id, state (waiting, active, completed, failed), enqueuedAt and finishedAt, 404 once unknown or expired, 400 for a non-uuid id. Job ids are random uuids and pings expire after an hour. The worker logs each job, keeps reconnecting while Redis is down and stops cleanly on SIGINT/SIGTERM; `bun --filter @relay/worker dev` runs it and `bun run dev` starts it with the rest. The status page's Queue section sends a ping and shows it completed with the round-trip time, "no worker picked it up" after 10s without a worker, and "Queue unavailable" while Redis is down. A round-trip test runs the real worker against the Compose Redis on a throwaway queue. Owner checked.
- Realtime (`@relay/shared/realtime`, `apps/worker/src/heartbeat.ts`, `apps/api/src/realtime.ts`, `apps/api/src/events.ts`): Server-Sent Events from Redis pub/sub per ADR 0001. The worker publishes `{ event: "heartbeat", data: { sentAt } }` to the `relay:system` channel every 3s. The API holds one ioredis subscriber per process, drops any message that fails the Zod schema, and fans the rest out to every client of `GET /events` (`text/event-stream`, documented in OpenAPI). Each stream opens with `retry: 3000`, sends a `: keep-alive` comment every 5s, and sets `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`; only `sentAt` leaves the API. The status page's Realtime section listens on `/api/events` and shows connecting, live with seconds since the last heartbeat, latency and count, "No heartbeat for N s: is the worker running?" after 10s, and "Connection lost: reconnecting" while the API is down, reopening the stream itself when the browser gives up. Events arrive one at a time through the rewrite under `next dev` and the standalone server, heartbeats resume after a Redis restart without restarting anything, and the API exits cleanly on SIGINT with streams open. Tests cover the frame format, keep-alive, unsubscribe on disconnect, and a real worker-to-API round trip on a throwaway channel against the Compose Redis. Owner checked.
- Blank map (`apps/web/components/map/base-map.tsx`, `/map`): maplibre-gl 6.20.0 per ADR 0001 with OpenFreeMap's Liberty style, no key. `BaseMap` is the only place the map library is used; it centres on Leeds at zoom 12, adds the navigation control and keeps MapLibre's default attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap). The /map page loads it client-only through `next/dynamic` with `ssr: false` and fills the content area; 6.2 adds the vans on top. The maplibre CSS survives the Turbopack Tailwind loader under `next dev` and the standalone server. `BaseMap` sets MapLibre's worker URL to the worker asset Turbopack emits, and tiles render under `next dev`, the standalone server and the Docker image. Owner checked.
- Docker (`apps/api/Dockerfile`, `apps/worker/Dockerfile`, `apps/web/Dockerfile`, `.dockerignore`, `compose.yaml`): one linux/amd64 image per deployable app, each a build stage on `oven/bun:1.4.5` and a runtime on `oven/bun:1.4.5-slim` running as `bun`. The api and worker images install only their own workspace's production dependencies (`bun install --frozen-lockfile --production --filter`) and run the TypeScript sources directly; the web image runs the standalone `server.js` on Bun on port 3100 with `API_ORIGIN` as a build argument (`http://api:4000` in Compose). `.dockerignore` keeps every `.env` except `.env.example`, `node_modules`, build output, `.git`, `.claude` and docs out of the build context. The `app` Compose profile adds `migrate` (one-shot from the api image), `api` (healthcheck on `/health`), `worker` and `web` (healthcheck on `/status`, after the api is healthy), with the `.env.example` defaults pointed at the `postgres` and `redis` service names; plain `docker compose up -d --wait` still starts only Postgres and Redis. `docker compose --profile app up -d --wait --build` brings it up with the status page all green (API, Postgres, Redis, queue ping, realtime heartbeat), the worker can be stopped and started with the status page following, and `down` stops in about a second. No `.env` is in the images. Owner checked.
- CI (`.github/workflows/ci.yml`): GitHub Actions on pull requests to master and pushes to master, read-only token, no secrets, actions pinned to commit SHAs. The `check` job sets up Bun 1.4.5 from `packageManager`, then runs install with --frozen-lockfile, format:check, lint, typecheck, tests against the Compose Postgres and Redis (`docker compose up -d --wait postgres redis`) and build. The `docker` job builds the api, worker and web images for linux/amd64 without pushing. Owner checked.
- Decision note and run instructions: docs/decisions/next-on-bun.md records where Next.js runs on Bun, what was tested, how to tell Bun from Next.js when something breaks (the standalone build served `/status` on Node 25.3.0), and the order and changes for switching web, API or worker to Node behind an ADR. The README's run instructions (install, Compose, migrate, `bun run dev`, the whole stack in Docker, checks) were followed by the owner. Owner checked.
- Seven workspaces per ADR 0001: apps/web, apps/api, apps/worker, packages/shared, packages/db, packages/sim, packages/config.

## Broken

Nothing yet.

## Not tested

Nothing yet.

## Missing

Everything in docs/ROADMAP.md from 1.1 on.

## Findings

- ADR 0001 is Accepted. Bun is 1.4.5, the pinned version. Docker 29.8.1, Compose 5.7.1 and Buildx 0.39.0 work.
- The repo is local only, with no GitHub remote. The owner is not publishing it yet. Pushing and PRs are skipped until there is a remote, and 0.13 (CI on GitHub Actions) needs one.
- The default branch is master, not main. The owner chose this. Step branches are cut from master.
- TypeScript is pinned to 6.0.3, not the latest 7.x, because typescript-eslint 8.74.0 supports only TypeScript below 6.1.
- The owner confirmed `typescript` and `@types/bun` are covered by PRODUCT.md (strict TypeScript, Bun everywhere) without their own ADR.
- PostGIS is pinned to 3.6 on PG 18 to match Neon, although 18-3.7 exists. The postgis/postgis image is amd64 only. From PG 18 its volume mounts at /var/lib/postgresql.
- postgres.js 4.x was released after drizzle-orm 0.45.4. A probe and the 0.6 tests show they work together (types, migrations, timestamptz, savepoints, rollback). postgres 3.4.10 is the fallback if v4 breaks something.
- `bun run test` needs the Compose stack running, and Turborepo never caches it, because the db tests depend on database state.
- drizzle-kit needs a schema file to exist, so packages/db/src/schema.ts is empty until 2.2.
- `bun run build` builds the web app with standalone output and copies `.next/static` into `.next/standalone/apps/web/.next/`.
- The web app uses port 3100, not 3000, because port 3000 is taken on the owner's machine.
- `next build` needs `@types/node` to resolve from apps/web. Under Bun's isolated linker it is only a transitive dependency of `@types/bun`, so bunfig.toml hoists it with `publicHoistPattern` instead of adding a direct dependency.
- Generated shadcn files (`components/ui/**`, `hooks/use-mobile.ts`) have four lint rules off: consistent-type-definitions, no-confusing-void-expression, restrict-template-expressions and react-hooks/set-state-in-effect. They are not hand-fixed, so `shadcn add --overwrite` stays safe.
- `agentRules: false` in next.config.ts stops `next dev` writing an AGENTS.md. No Google Fonts: the system font stack keeps builds offline. `cacheComponents` and `partialPrefetching` are off.
- shadcn and tw-animate-css are devDependencies; the build passes that way. `lib/utils.ts` is generated and only re-exports `cn`; components import `cn` directly.
- The Prettier Tailwind plugin applies to `apps/web/**` only, set in packages/config/prettier.json.

- The API uses Bun's built-in RedisClient for the readiness ping, so no Redis dependency yet. A Node fallback would swap that one check to ioredis. With Redis stopped, `/ready` takes the full 2s timeout because Bun's client waits while reconnecting.
- API routes live at the root (`/health`, not `/api/health`); the 0.8 rewrite maps `/api/:path*` to the API's `/:path*`. The Scalar viewer loads the spec from the relative `./openapi.json` so it works behind the rewrite.
- The ping routes have no auth, like `/ready`. Phase 1 should make them admin-only or local-only. Hourly expiry bounds what they leave in Redis.
- BullMQ 6 loads ioredis as an optional peer, so apps/api and apps/worker list ioredis directly. `skipWaitingForReady` is not used: with `enableOfflineQueue: false` it fails BullMQ's start-up version check and the connection never recovers. A ping sent before the API has ever connected to Redis gets a 503 but may still be added once Redis comes up.
- `@relay/api` has `@relay/worker` as a devDependency, only so the round-trip test runs the real worker processor.
- The API now uses two Redis clients: Bun's RedisClient for the readiness ping and ioredis (through BullMQ) for the queue.
- `GET /events` has no auth, like `/ready`, and carries only a timestamp on one system-wide channel. Phase 1 must put it behind a session and move to per-org channels; once job changes flow (4.6) it needs a tenant isolation test.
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

## Needs your run

Nothing yet.
