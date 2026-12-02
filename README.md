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

## Run it locally

You need [Bun](https://bun.com) 1.4.5 (the version pinned in `package.json`) and Docker with Compose and Buildx. Ports 3100, 4000, 5432 and 6379 must be free.

1. Install dependencies:

   ```
   bun install --frozen-lockfile
   ```

2. Start Postgres (with PostGIS) and Redis in Docker Compose, and wait until both are healthy:

   ```
   docker compose up -d --wait
   ```

3. Apply the database migrations:

   ```
   bun run db:migrate
   ```

4. Seed the demo organisation, Northline Couriers: its depot, 12 drivers and vans, about 250 jobs for today and 90 days of history. Running it again replaces the data with the same content.

   ```
   bun run db:seed
   ```

5. Start the API, the worker and the web app together:

   ```
   bun run dev
   ```

Then open:

- http://localhost:3100/status: API, Postgres, Redis, the queue ping and the realtime heartbeat, all green when the stack is healthy
- http://localhost:3100/map: the map of Leeds
- http://localhost:4000/docs: the API reference, from the OpenAPI spec at http://localhost:4000/openapi.json

No `.env` file is needed. The dev, test, migrate and seed scripts read the safe local defaults in `.env.example`, which match the Compose services. The web app proxies `/api/*` to the API at `API_ORIGIN` (default http://localhost:4000), fixed when it is built.

Stop the dev servers with Ctrl+C and the services with `docker compose down`. `docker compose down -v` also deletes the database volume.

## Whole stack in Docker

Each app has a Dockerfile (linux/amd64, on Bun). The `app` Compose profile builds them and runs migrations, the API, the worker and the web app alongside Postgres and Redis. Stop any local dev servers first, since it uses the same ports:

```
docker compose --profile app up -d --wait --build
```

The same URLs work: the web app on http://localhost:3100 and the API docs on http://localhost:4000/docs. `docker compose --profile app down` stops everything.

## Checks

```
docker compose up -d --wait
bun run check
```

`bun run check` runs format, lint, typecheck, test and build in that order. The tests need the Compose services running: the database tests in packages/db run against the Compose Postgres, each in a transaction that is rolled back, and the queue and realtime tests use the Compose Redis. `bun run format` fixes formatting.

After changing `packages/db/src/schema.ts`, generate a migration with `bun run db:generate`.

## Next.js on Bun

Bun is the runtime everywhere, including Next.js in production, which Next.js does not officially support. [docs/decisions/next-on-bun.md](docs/decisions/next-on-bun.md) records what was tested, how to tell whether Bun is the cause when something breaks, and how to switch an app to Node if it has to.
