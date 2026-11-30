# Status

Facts only. /audit rewrites this file; /step adds to Done after the owner approves.

## Done

- 0.2 Review ADR 0001, install Docker, check Bun, create the repo.
- 0.3 Monorepo scaffold.
- 0.4 Environment loader.
- 0.5 Local infrastructure.
- 0.6 Database package.
- 0.7 API.

## Works

- Bun workspaces with Turborepo: `bun install --frozen-lockfile` and `bun run check` (format, lint, typecheck, test, build) pass from the root.
- The shared ESLint config in packages/config rejects `any` in every workspace, and a bun test proves it.
- Prettier check fails on badly formatted files. CLAUDE.md and docs/ are excluded on purpose.
- `.env` is gitignored; `.env.example` holds local defaults only.
- Environment loader in packages/shared (`@relay/shared/env`): apps/api and apps/worker validate DATABASE_URL and REDIS_URL at startup and exit 1 with one line per invalid variable, never echoing values. Owner checked a missing environment, a wrong URL scheme and the .env.example defaults.
- Docker Compose (`compose.yaml`) runs postgis/postgis:18-3.6 (PG 18.6, PostGIS 3.6.4) and redis:8.12.0-alpine, both healthy via healthchecks and bound to 127.0.0.1. Postgres data persists in the `pgdata` volume; Redis does not persist and uses noeviction. The .env.example URLs connect from the host. Owner checked.
- Database package (`@relay/db`): Drizzle ORM 0.45.4 on postgres.js 4.2.0, `createDb(url)`, `runMigrations(db)` and `bun run db:migrate`. The first migration runs CREATE EXTENSION IF NOT EXISTS postgis; migrating twice changes nothing. `withRollback` runs each test in a rolled-back transaction, and tests confirm PostGIS 3.6 against the Compose Postgres. A missing database fails the tests with ECONNREFUSED, and a bad DATABASE_URL makes migrate exit 1 without echoing the value. Owner checked.
- API (`@relay/api`): Hono with @hono/zod-openapi on `Bun.serve`, port from `PORT` (default 4000). `GET /health` is liveness and touches nothing. `GET /ready` checks Postgres (`select 1`) and Redis (ping) with a 2s timeout each, returning 200 or 503 with each check up or down and never error text. `/openapi.json` serves OpenAPI 3.1 generated from the route schemas and `/docs` serves Scalar. Readiness recovers when Redis or Postgres comes back without a restart, and SIGINT/SIGTERM exits cleanly. `bun --filter @relay/api dev` runs it. Owner checked.
- Seven workspaces per ADR 0001: apps/web, apps/api, apps/worker, packages/shared, packages/db, packages/sim, packages/config.

## Broken

Nothing yet.

## Not tested

Nothing yet.

## Missing

Everything in docs/ROADMAP.md from 0.8 on.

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
- `bun run build` executes no tasks until a workspace has a build script (0.8).

- The API uses Bun's built-in RedisClient for the readiness ping, so no Redis dependency yet. A Node fallback would swap that one check to ioredis. With Redis stopped, `/ready` takes the full 2s timeout because Bun's client waits while reconnecting.
- API routes live at the root (`/health`, not `/api/health`); the 0.8 rewrite maps `/api/:path*` to the API's `/:path*`. The Scalar viewer loads the spec from the relative `./openapi.json` so it works behind the rewrite.

## Needs your run

Nothing yet.
