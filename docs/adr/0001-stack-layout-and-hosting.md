# 0001: Stack, repo layout and hosting

Status: Accepted
Date: 2026-11-30
Roadmap: 0.1
Supersedes: none

## Context

PRODUCT.md fixes the base: one monorepo, strict TypeScript, Next.js 16 with React, Tailwind, shadcn/ui and TanStack Query, Bun everywhere (Next.js included), Docker and Compose, Postgres with PostGIS, GitHub Actions, a public repo, hosting that is free with no card. It leaves open the API framework, the query layer, auth, the queue, realtime, the map, monorepo tooling, lint, format and test tools, and the hosts. CLAUDE.md adds: Redis is a queue and pub/sub only (invariant 6), Next renders and routes only (3), and the free hosted API sleeps, so it catches the simulation up on request (PRODUCT.md).

No code exists yet. The facts below were checked on 2026-11-30.

### Current versions (npm registry, `npm view <pkg> version`)

next 16.4.6, react 19.3.1, bun 1.4.5 (1.4.2 installed locally), hono 4.13.23, @hono/zod-openapi 1.6.3, @scalar/hono-api-reference 0.12.27, elysia 1.4.32, fastify 5.12.8, drizzle-orm 0.45.4, drizzle-kit 0.31.11, postgres (postgres.js) 4.2.0, prisma 8.0.0-rc.36 (the latest tag is a release candidate), kysely 0.29.9, better-auth 1.7.29, bullmq 6.7.10, ioredis 6.1.0, pg-boss 12.40.0, maplibre-gl 6.20.0, leaflet 1.9.4, turbo 2.11.13, eslint 10.16.0, typescript-eslint 8.74.0, eslint-config-next 16.4.6, prettier 3.10.1, @biomejs/biome 2.6.9, @playwright/test 1.65.1, vitest 5.1.2, zod 4.6.7, tailwindcss 4.3.5, @tanstack/react-query 5.108.4.

### Next.js on Bun: what was run

In a throwaway app in the session scratchpad (not in this repo), created with `bun create next-app@16.4.6 --ts --tailwind --app --use-bun`, with `output: "standalone"`, a `/api/:path*` rewrite to a stub Bun API, and a dynamic page that prints the runtime:

1. `bun --bun next build` with Bun 1.4.2: build and type check passed.
2. `bun --bun next start`: the dynamic page rendered with `process.versions.bun` = 1.4.2. Next warns that `next start` is not meant for standalone output, so production uses `bun server.js` instead.
3. `bun .next/standalone/server.js`: page rendered on Bun 1.4.2.
4. Through the rewrite, a `Set-Cookie` from the API reached the browser and came back on the next request (first-party cookie works).
5. Through the rewrite, a `text/event-stream` response arrived one event per second, not buffered. SSE works through the Next proxy.
6. A two-stage Dockerfile (`oven/bun:<v>` build, `oven/bun:<v>-slim` run, `USER bun`, `CMD ["bun", "server.js"]`) built with `docker buildx build --platform linux/amd64` and served the page. Done for Bun 1.4.2 and 1.4.5. Image size 332 MB.

The Next.js docs bundled with 16.4.6 (`node_modules/next/dist/docs`) do not mention Bun, which confirms Bun is not an official target. Not tested: WebSocket upgrades through the rewrite, and Next.js on Vercel's Bun runtime (needs an account, done in 3.4).

### Hosts (official pages fetched 2026-11-30 unless marked)

- **Render** ([docs/free](https://render.com/docs/free)): free web services spin down after 15 minutes without traffic and take about a minute to wake. 750 free instance hours per workspace per month. 0.1 CPU and 512 MB RAM. Only web services, Postgres, Key Value and static sites can be free; background workers cannot. Free Postgres expires 30 days after creation. Free Key Value does not persist to disk. Above the included bandwidth, services are suspended for the month if no payment method is on file. The page does not say whether a card is needed to sign up; secondary sources say not ([hostafrica](https://hostafrica.co.za/blog/web-development/render-free-tier-hcode/), [justinmckelvey](https://justinmckelvey.com/blog/is-render-free)) and that included bandwidth fell to 5 GB in April 2026 ([agentdeals](https://agentdeals.dev/vendor/render)). **Unverified**: card rule and the 5 GB figure.
- **Vercel Hobby** ([plans/hobby](https://vercel.com/docs/plans/hobby)): free; 100 GB transfer, 1M function invocations, 4 active CPU hours a month; over the limit a feature waits 30 days rather than billing. The page asks for a card only when upgrading to Pro. Bun runtime ([runtimes/bun](https://vercel.com/docs/functions/runtimes/bun)): "available in Beta on all plans", set with `bunVersion` (`1.4.x` or `1.x`) in vercel.json, Next.js builds with `bun run --bun next build`; routing middleware must stay on Node ([Bun docs](https://bun.com/docs/guides/deployment/vercel)). **Unverified**: the Hobby non-commercial clause was not on the fetched page; a portfolio is personal use either way.
- **Koyeb**: since February 2026 sign-up reportedly needs a card with a $29 pre-authorisation ([snapdeploy](https://snapdeploy.dev/blog/koyeb-vs-free-container-tier), a competitor). Not confirmed on koyeb.com. Excluded under invariant 1 while that stands.
- **Neon** ([plans](https://neon.com/docs/introduction/plans), [extensions](https://neon.com/docs/extensions/pg-extensions)): Free is $0, 100 CU-hours per project a month, 1 GB storage per project, scale to zero after 5 minutes, 5 GB transfer. PostGIS is supported (3.6.4 on PG18) with no free-plan restriction listed. Over a limit, compute is suspended; nothing is billed or deleted. No card mentioned for Free.
- **Supabase** ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing)): free projects pause after a week of low activity; 0.5 GB database per secondary sources.
- **Upstash Redis** ([pricing](https://upstash.com/pricing/redis)): free 500K commands a month, 250 MB, 10 GB bandwidth; a card upgrades the database to pay-as-you-go, so none is needed for free. Over the limit, commands error ([agentdeals](https://agentdeals.dev/vendor/upstash)).
- **OpenFreeMap** ([openfreemap.org](https://openfreemap.org)): free vector tiles, no key, no registration, no stated request limit, commercial use allowed, no SLA. Attribution to OpenMapTiles and OpenStreetMap is required; MapLibre adds it automatically.
- **GitHub Actions and GHCR**: free for public repositories. Not re-checked for this ADR; 3.1 re-checks with the rest of the hosts.

### Libraries on Bun

- BullMQ runs its full test suite on Bun in CI since January 2026 ([bullmq.io](https://bullmq.io/articles/benchmarks/bunjs-vs-nodejs/)).
- Playwright 1.65 (November 2026) runs its test runner under Bun with `bunx --bun playwright test`, tested in its CI on Bun 1.4.3 ([testdino summary](https://testdino.com/blog/playwright-1-65-release); official notes not fetched).
- Better Auth has an organization plugin with members and roles ([docs](https://better-auth.com/docs/plugins/organization)). Its Hono mount and Drizzle adapter were not checked against the current version; 1.1 checks them.

## Options

### Stack

#### Option A: Bun-native
Elysia, Drizzle, Better Auth, BullMQ, WebSockets on `Bun.serve`, Biome, bun test.
Pros: fastest on Bun, end-to-end types with Eden, one tool for lint and format. Cons: Elysia is tied to Bun, so the Node fallback that invariant 7 keeps open would mean rewriting the API. WebSockets don't pass through the Next rewrite (not tested), so the browser would connect to the API directly and the first-party cookie setup breaks. Elysia and Biome are rare in job ads. Cost: free.

#### Option B: Portable TypeScript (recommended)
- API: Hono with @hono/zod-openapi, so route schemas generate OpenAPI, shown with Scalar. Zod 4 for validation in the API and the shared package.
- Data: Drizzle ORM with postgres.js and drizzle-kit migrations. Drizzle has PostGIS geometry columns; raw SQL is easy for the rest.
- Auth: Better Auth, mounted in the API, using the Drizzle adapter. Session and tenancy design is left to 1.1.
- Queue: BullMQ on Redis.
- Realtime: Server-Sent Events from the API through the Next rewrite, fanned out from Redis pub/sub. Polling when hosted (6.4).
- Map: MapLibre GL JS with OpenFreeMap vector tiles.
- Monorepo: Bun workspaces with Turborepo.
- Lint and format: ESLint 10 flat config with typescript-eslint (strict, type-checked) and eslint-config-next, plus Prettier with the Tailwind plugin.
- Tests: bun test for unit and integration tests against real Postgres and Redis; happy-dom and Testing Library for components where needed; Playwright for end-to-end (9.1), run with `bunx --bun`.

Pros: Hono runs on Bun and Node unchanged, so the invariant 7 fallback is cheap. SSE through the rewrite was tested and keeps auth cookies first-party. Drizzle handles PostGIS without escape hatches. ESLint, Prettier, Playwright and Turborepo are common in job ads, and bun test uses the Jest API, so the skills carry over. Cons: two tools for lint and format, which is slower than Biome. Hono has no built-in DI or structure, so the layout has to come from our own conventions. SSE is one-way, which is all this product needs. Cost: free.

#### Option C: Enterprise Node-style
NestJS, Prisma, Passport, BullMQ via @nestjs/bullmq, Socket.IO, ESLint and Prettier, Vitest or Jest.
Pros: NestJS and Prisma show up most in UK job ads. Cons: Prisma's latest tag is a release candidate and PostGIS columns need `Unsupported` types and raw queries. Vitest and Jest run on Node, which needs an ADR under invariant 7. Socket.IO needs a direct connection to the API, which breaks first-party cookies. Heavier memory use matters on 512 MB free instances. Cost: free.

### Hosting

#### Option H1: Vercel for web, Render for API and worker, Neon, Upstash (recommended)
Web on Vercel Hobby with `bunVersion: "1.4.x"`. It doesn't sleep, so the first paint is fast while the API wakes (3.5). The `/api` rewrite points at Render. The API and worker share one free Render web service, a Docker image built in CI, since free background workers don't exist. Postgres on Neon Free with PostGIS. Redis on Upstash Free. Images on GHCR.
Cons: Vercel's Bun runtime is beta and untested here with Next.js. Render wakes in about a minute. Upstash's 500K commands a month needs watching (see Consequences). Cost: $0, no card on any of the four as far as checked.

#### Option H2: Render for everything except the database
Web and API as two free Render Docker services, Neon for Postgres, Render Key Value for Redis.
Pros: one host and one deploy method, both images built the same way as Compose. The Docker image on Bun was tested locally. Cons: the web app also sleeps, so a recruiter's first visit waits on two cold starts. Free Key Value does not persist and is reached only from inside Render (reachability unverified). Both services share 750 hours, which is enough because sleeping services use none. Cost: $0.

#### Option H3: Supabase for Postgres instead of Neon
Same as H1 with Supabase. Pros: also has PostGIS and a dashboard. Cons: pauses after a week without activity (the nightly reseed would keep it awake, but that's a dependency on the job running), 0.5 GB versus 1 GB, and only two free projects. Cost: $0.

## Decision

Recommendation: Option B for the stack and H1 for hosting.

Hono and Drizzle keep the API portable if Bun breaks, and SSE was the only realtime option shown to work through the first-party rewrite. Job relevance pushed lint, format, end-to-end tests and the task runner towards ESLint, Prettier, Playwright and Turborepo. It pushed against Option C's NestJS, which costs too much on Bun and the free tier. For hosting, H1 is the only setup where the web app stays awake on a free tier with no card. If Vercel's Bun runtime fails in 3.4, fall back to H2 for the web app; that image was tested.

Pinned: Bun 1.4.5 (`packageManager: bun@1.4.5`, `oven/bun:1.4.5` images, `bunVersion: "1.4.x"` on Vercel). The owner upgrades the local 1.4.2 in 0.2. Next.js 16.4.x, React 19.3.x. Exact versions are pinned in 0.3.

### Layout

```
apps/web        Next.js: pages and client components only
apps/api        Hono: HTTP, auth, OpenAPI, SSE, hosted catch-up
apps/worker     BullMQ workers and the local simulation runner
packages/shared env loader, Zod schemas, job state machine, shared types
packages/db     Drizzle schema, migrations, connection, test helpers
packages/sim    pure simulation core and positionAt (4.2, 4.3)
packages/config shared tsconfig, ESLint and Prettier configs
```

Dependencies this ADR allows: everything named in Option B and H1, including @hono/zod-openapi, @scalar/hono-api-reference, zod, postgres, drizzle-orm, drizzle-kit, better-auth, bullmq, ioredis (needed by BullMQ), maplibre-gl, turbo, eslint, typescript-eslint, eslint-config-next, prettier, prettier-plugin-tailwindcss, @playwright/test, happy-dom, @testing-library/react, and the Docker images postgis/postgis, redis and oven/bun. Anything else needs its own ADR.

## Consequences

- Easier: a Node fallback is a runtime swap, not a rewrite. Hono, Drizzle, BullMQ and the standalone Next server all run on Node. That fallback still needs its own ADR under invariant 7.
- Easier: cookies stay first-party, because the browser only ever talks to the web origin.
- Harder: hosted, the API and worker share one 512 MB container. 3.1 decides how.
- Watch: Upstash commands. BullMQ polls Redis while a worker is running, so a worker idling all month could use up 500K commands. Hosted, it only runs while the container is awake. 3.1 sets the worker options and checks the numbers.
- Watch: Render bandwidth (reported as 5 GB) and Neon's 100 CU-hours and 1 GB. The seed's 90 days of history must fit in 1 GB, which 2.5 checks.
- Watch: Vercel's Bun runtime is beta. 3.4 confirms Next.js works there; if not, use H2 for the web.
- Watch: Bun and Next.js releases can break each other (a Next 16.3 and Bun 1.3.13 bug was reported in [simstudioai/sim#6236](https://github.com/simstudioai/sim/pull/6236)). Pin both exactly, and CI builds the Docker image on every PR (0.13).
- Back out: each choice sits behind its own package (db, the queue in worker, map in one web component), so any one can be replaced with an ADR that supersedes this one for that part.
