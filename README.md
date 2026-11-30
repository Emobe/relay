# Relay

Delivery operations platform for Northline Couriers, a fictional Leeds courier. A simulation, not live tracking: vans run their routes on the clock while dispatchers watch, bring in new orders and assign them. All data is fake; every layer behind it is real code.

## Layout

```
apps/web        Next.js: pages and client components only
apps/api        Hono: HTTP, auth, OpenAPI, SSE, hosted catch-up
apps/worker     BullMQ workers and the local simulation runner
packages/shared env loader, Zod schemas, job state machine, shared types
packages/db     Drizzle schema, migrations, connection, test helpers
packages/sim    pure simulation core
packages/config shared tsconfig, ESLint and Prettier configs
```

## Checks

Requires Bun 1.4.5.

```
bun install --frozen-lockfile
bun run check
```

## Local services

Postgres with PostGIS and Redis run in Docker Compose, on the URLs in `.env.example`:

```
docker compose up -d --wait
```

`bun run check` needs them running: the database tests in packages/db run against the Compose Postgres. Each test runs in a transaction that is rolled back.

Apply migrations with `bun run db:migrate`. After changing `packages/db/src/schema.ts`, generate a migration with `bun run db:generate`.

Full run instructions come with roadmap item 0.14.
