# 0004: Deployment

Status: Accepted
Date: 2026-12-06
Roadmap: 3.1
Supersedes: 0001 in part (the Redis host only: Render Key Value instead of Upstash)

## Context

PRODUCT.md fixes hosting as free with no card, and says the hosted API sleeps when idle and the app must cope with cold starts. Hosted, nothing runs in the background: the API catches the simulation up on request. The demo org is reseeded nightly with today's date. ADR 0001 chose Vercel Hobby for the web app, one free Render web service shared by the API and the worker, Neon Free for Postgres, Upstash Free for Redis, and images on GHCR. It left four things to this ADR: how the API and worker share the 512 MB container, the BullMQ worker options and Upstash's command budget, and a re-check of each host's terms. Invariants that bind here: 1 (free), 5 (deterministic simulation), 6 (Redis is never a source of truth), 7 (Bun everywhere), 9 (no secrets in git).

### The code today

- Three Dockerfiles. The API image carries packages/shared, packages/db (source, the seed and the migrations) and apps/api. It does **not** carry packages/sim, which the seed needs for `loadRoutes` and `routes.geojson`, and which the hosted catch-up (4.5) will need too. The worker image carries packages/shared and apps/worker.
- Migrations run with `bun src/migrate-cli.ts` in packages/db. Compose runs them as a one-shot service from the API image before the API starts. Nothing runs them at API startup.
- `bun run db:seed` runs `apps/api/src/seed-cli.ts`. It signs into the demo account, creating it if needed, with a password derived from `BETTER_AUTH_SECRET`, then replaces the Northline org's data. It loads the API's env schema, so it requires `REDIS_URL` and `WEB_ORIGIN` although it uses neither.
- The worker runs one BullMQ worker (the ping queue) and a heartbeat publishing every 3 s. The API holds a BullMQ Queue, a Redis subscriber for SSE and Bun's RedisClient for `/ready`.
- `/health` touches nothing; `/ready` checks Postgres and Redis.
- CI (`.github/workflows/ci.yml`) uses no secrets and builds every image without pushing.
- STATUS.md findings: reseeding leaves about 100 MB of dead tuples until autovacuum (152 MB right after a second run, 56 MB after a vacuum); changing the hosted secret makes the demo button answer 503 until the demo account is reset; deleting the demo user is refused once it has job events, deleting the organisation still works.

### What was run (2026-12-06)

On Docker Desktop on this machine, the current `apps/api` and `apps/worker` images built with `docker buildx build --platform linux/amd64`. On a throwaway Docker network, with postgis/postgis:18-3.6 and redis:8.12.0-alpine started as in compose.yaml and migrations applied from the API image, each setup ran idle for 120 s. `docker stats` gave memory, and Redis `INFO commandstats` gave commands after `CONFIG RESETSTAT`. Everything was removed afterwards.

| Setup | Memory at 10 s | Memory at 120 s | Redis commands in 120 s |
| --- | --- | --- | --- |
| API image alone | 68 MiB | 56 MiB | 12 (connection setup only) |
| API image plus a BullMQ worker in the same process (a probe script that imported `src/index.ts` and started a `Worker` with the ping worker's options) | 70 MiB | 67 MiB | 257 |
| Worker image (BullMQ worker and heartbeat) | 34 MiB | 34 MiB | 287 (42 of them heartbeat publishes) |

In the combined run, the top-level calls were 24 `BZPOPMIN`, 28 `EVALSHA` and 2 `EVAL`. Most of the rest (`RPOPLPUSH`, `ZRANGE`, `ZPOPMIN`, `DEL`, `HMGET`, 25 each) run inside BullMQ's Lua scripts, which Redis counts separately. The idle worker therefore sends about 27 top-level commands a minute, or about 122 counting script internals.

Read from the bullmq 6.7.10 source in the image: defaults are `drainDelay: 5` (seconds of blocking poll when the queue is empty) and `stalledInterval: 30000` (ms). With no delayed jobs, the block time is `max(drainDelay, minimumBlockTimeout)`, so raising `drainDelay` does lengthen the idle poll.

### Hosts (official pages fetched 2026-12-06 unless marked)

- **Render free web service** ([docs/free](https://render.com/docs/free), [pricing](https://render.com/pricing)): 0.1 CPU and 512 MB. It spins down after 15 minutes without inbound HTTP or WebSocket traffic and spins up on the next request in "about one minute". Browsers get a loading page meanwhile; what a proxied request gets is not stated. 750 instance hours per workspace a month; when they run out, free services are suspended until next month. The Hobby workspace includes 5 GB bandwidth and 500 build minutes a month. Without a payment method, going over the bandwidth suspends free services for the month. Free services have no one-off jobs, no shell, a single instance, an ephemeral filesystem, may be restarted at any time, and can send private network requests but not receive them. The pre-deploy command is "available for paid web services, private services, and background workers" ([deploys](https://render.com/docs/deploys)), so not on free. Image-backed services need a `linux/amd64` image, can pull public images from any registry without a credential, and are redeployed by a deploy hook with an `imgURL` parameter naming the tag or digest ([deploying-an-image](https://render.com/docs/deploying-an-image), [deploy-hooks](https://render.com/docs/deploy-hooks)). Health checks gate a deploy: no traffic moves to the new instance until the check passes, and the deploy is cancelled after 15 minutes ([health-checks](https://render.com/docs/health-checks)). **Unverified**: whether deploy hooks, image-backed deploys and health checks are all available on the free instance type (the pages do not mention plans); whether sign-up asks for a card. Render's own article says no card is needed ([render.com article](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026)), but forum threads report being asked for one "for verification purposes" ([community](https://community.render.com/t/free-but-credit-card-first/24630)). 3.2 confirms both.
- **Render Key Value free** ([key-value](https://render.com/docs/key-value), [pricing](https://render.com/pricing), [docs/free](https://render.com/docs/free)): 25 MB RAM, 50 connections, one per workspace. No persistence: a restart, which Render may do at any time, deletes the data. New instances run Valkey 8. The maxmemory policy is chosen at creation, and Render recommends `noeviction` for job queues. Internal connections are unauthenticated by default; external access is off unless an IP allow list is set. No command limit is mentioned. **Unverified**: whether a free web service and a free Key Value share the 750 hours, and BullMQ 6 on Valkey 8 (not run here).
- **Upstash Redis free** ([pricing](https://upstash.com/pricing/redis)): 500K commands a month, 250 MB (256 MB in the same page's table), 10 GB bandwidth, one database. Adding a card upgrades to pay-as-you-go. The over-limit behaviour on free is not stated on the page. Upstash's BullMQ page says "BullMQ accesses Redis regularly, even when there is no queue activity" and recommends a fixed paid plan for BullMQ ([integrations/bullmq](https://upstash.com/docs/redis/integrations/bullmq)). **Unverified**: whether commands inside a Lua script count once or each (a forum reply says once).
- **Neon Free** ([plans](https://neon.com/docs/introduction/plans)): $0, 100 CU-hours per project a month (400 hours at 0.25 CU), 1 GB storage per project, 5 GB egress, suspends after 5 minutes idle (cannot be turned off), 6 hours of restore history capped at 1 GB of changes. Over the compute or egress limit, compute is suspended until next month; over storage, writes fail; nothing is deleted. The pooled connection string (`-pooler` host) is PgBouncer in transaction mode, which supports protocol-level prepared statements but not `SET`, session advisory locks or `LISTEN`. Neon says migrations should use the direct string ([connection-pooling](https://neon.com/docs/connect/connection-pooling)). The plans page does not say whether a card is needed for Free; ADR 0001 found none mentioned. PostGIS on PG 18 was checked in ADR 0001, not again here.
- **Vercel Hobby** ([plans/hobby](https://vercel.com/docs/plans/hobby), page dated 2026-11-12): free; 100 GB fast data transfer, 1M function invocations, 4 active CPU hours, 100 deployments a day; over a limit, the feature waits 30 days. A card is asked for only when upgrading. The Bun runtime is "available in Beta on all plans"; `bunVersion` accepts `"1.4.x"` (the Rust rewrite, our 1.4.5) or `"1.x"` (1.3.14); Next.js builds with `bun run --bun next build` ([runtimes/bun](https://vercel.com/docs/functions/runtimes/bun)). Vercel waits up to 120 s for the first byte from an external rewrite target, on all plans, since May 2025 ([changelog](https://vercel.com/changelog/cdn-origin-timeout-increased-to-two-minutes)). Deploy hooks need a connected Git repository, deploy a chosen branch, are rate limited to 60 an hour, and do not fire when `github.enabled` is false ([deploy-hooks](https://vercel.com/docs/deploy-hooks)). **Unverified**: whether a hook still deploys when automatic Git deployments are turned off with `git.deploymentEnabled`.
- **GitHub Actions and GHCR**: standard hosted runners are free for public repositories ([Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). GitHub Packages is free for public packages, and container registry storage and bandwidth are "currently free", with a month's notice of any change ([Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)). Scheduled workflows run on the default branch, at most every 5 minutes, can take an IANA `timezone`, may be delayed under load ("including the start of every hour"), and **in a public repository are disabled after 60 days without repository activity** ([events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)).
- **Koyeb**: its pricing FAQ says "We require a credit card to prevent fraud and abuse" and verifies it with a $29 hold ([koyeb FAQ](https://www.koyeb.com/docs/faq/pricing)). It stays excluded under invariant 1.

### Not verified

Region names on Render and Neon (Frankfurt is the intent); the cold start time of our own image on Render; what Render returns to a proxied request during spin-up; Neon's wake time from suspend. 3.2 to 3.5 measure them on the real hosts.

## Options

### Redis host

#### Option R1: Upstash Free, with the worker tuned (ADR 0001)
Keep Upstash and set `drainDelay: 60` and `stalledInterval: 300000` on the hosted worker. Pros: already chosen; reachable from anywhere, including CI and a laptop; TLS. Cons: a budget to watch. At the measured default rate, 500K commands last 68 hours awake a month if script internals count, about 300 if not, against up to 744 hours Render could be awake. With the tuning, the estimate is roughly 10 commands a minute (calculated, not measured), which fits but leaves little room for real queue traffic. Upstash itself steers BullMQ users to a paid plan, and its free over-limit behaviour is not documented. One more account. Cost: $0.

#### Option R2: Render Key Value Free (recommended)
One free Key Value in the same Render region, reached on its internal URL, created with `noeviction`. Pros: no command limit stated, so BullMQ runs with its defaults and the hosted worker behaves like the local one; no extra account; private network only, so nothing is exposed to the internet. Losing data on restart is harmless, because Redis holds only queue jobs and pub/sub (invariant 6). Cons: 25 MB and 50 connections (we use four connections; pings expire after an hour); Valkey 8, not Redis 8, so BullMQ on Valkey is untested here; unreachable from GitHub Actions, which needs no Redis anyway. Cost: $0.

### API and worker in one container

#### Option W1: One process (recommended)
A hosted entry point in apps/api starts the API and, in the same Bun process, the BullMQ workers that apps/worker exports. The heartbeat stays off hosted, since hosted realtime is polling (6.4), and so does the worker's simulation loop (4.6), since hosted catch-up runs on request (4.5). Pros: measured 67 MiB against 512 MB; one process to start, stop and log; one set of shutdown code. Cons: a crash in a job takes the API down with it (the process restarts); apps/api gains a runtime dependency on @relay/worker (today a devDependency). Cost: $0.

#### Option W2: Two processes in one container
A small Bun supervisor starts `apps/api` and `apps/worker` as child processes, forwards SIGTERM and exits when either dies. Pros: the same entry points as Compose; one crash does not take the other with it. Cons: about 90 MiB (56 plus 34, measured separately) and two runtimes on 0.1 CPU; a supervisor to write and test. Cost: $0.

#### Option W3: No worker hosted
The hosted API runs without a worker, and the status page's queue check is hidden or marked "local only". Pros: least to run; with no worker, Redis hosting could even be dropped. Cons: the hosted demo no longer shows the queue that ADR 0001 and 0.9 built, and any later job that needs the queue has to be designed around its absence. Cost: $0.

### Migrations on release

#### Option M1: The release workflow runs them from the new image (recommended)
After pushing the image, the release workflow runs `docker run <image> bun src/migrate-cli.ts` in packages/db against Neon's direct connection string, then triggers the Render deploy. A failed migration stops the release before any deploy. Pros: the same artefact that will serve traffic runs the migrations; the result is visible in the Actions log; the API's startup stays fast, which matters for cold starts. Cons: the direct database URL becomes a GitHub secret; the old API keeps serving for a few minutes against the new schema, so every migration must be backward compatible with the previous release (add first, remove in a later release). Cost: $0.

#### Option M2: The API migrates at startup
Pros: no database secret in GitHub. Cons: every cold start pays for the check; a bad migration puts the API in a crash loop on Render instead of failing in CI; it needs the direct URL inside the API besides the pooled one. Cost: $0.

#### Option M3: Render's pre-deploy command
Not available on free web services ([deploys](https://render.com/docs/deploys)). Excluded.

### Nightly demo reset

#### Option N1: A scheduled workflow runs the seed from the released image (recommended)
A GitHub Actions schedule at about 03:17 Europe/London (off the hour, as GitHub advises) runs the seed with `docker run` from the image the last release pushed, against Neon's direct URL, then runs `VACUUM ANALYZE` on the reseeded tables so the dead tuples do not count against the 1 GB. Pros: the same code and routes as the running API; the free API is not woken or loaded; the run and its log are public in Actions. Cons: needs `BETTER_AUTH_SECRET` as a GitHub secret too, because the demo password is derived from it; GitHub disables the schedule after 60 days without repository activity. Cost: $0.

#### Option N2: A protected reset endpoint in the API, called by a schedule
Pros: no database secret in GitHub. Cons: wakes Render every night; the 91-day write takes about 5 s at full CPU here and would take far longer at 0.1 CPU, inside a request; a privileged endpoint on the public API is attack surface. Cost: $0.

#### Option N3: A scheduled workflow runs the seed from a checkout
`bun install` and `bun run db:seed` on the runner. Pros: no image needed. Cons: not the deployed artefact; a full install every night. Cost: $0. This is the fallback if N1's image route fails.

## Decision

Recommendation: R2, W1, M1 and N1, with the hosts from ADR 0001 apart from Redis.

The measurements decided the Redis host. BullMQ's idle polling would make Upstash's 500K-command budget the thing most likely to break the hosted demo, while Render Key Value has no command limit, lives next to the API and needs no extra account. That supersedes ADR 0001 for the Redis host only. W1 fits easily in 512 MB, as measured, and keeps the hosted container as simple as the local stack. M1 and N1 keep migrations and the reseed out of the sleeping API's startup and requests, so its cold start stays short. Job relevance favoured M1 and N1: release and scheduled workflows that build once, migrate, deploy and wait for readiness are common in job ads, and they show in a public Actions log.

The details:

- **Hosts.** Web: Vercel Hobby, `bunVersion: "1.4.x"`, functions in Frankfurt (`fra1`). API and worker: one free Render web service in Frankfurt, image-backed from GHCR, health check path `/ready`. Redis: one free Render Key Value in the same region, `noeviction`, internal URL only. Postgres: Neon Free in AWS Frankfurt (eu-central-1), PostGIS. Images: GHCR, public. 3.2 confirms the regions and that no step asks for a card.
- **Hosted image.** The API image also carries apps/worker's source and packages/sim (source and `data/`), so one image serves the API, its in-process worker, the migrations and the seed. It is tagged with the commit SHA and bakes it in as `RELEASE`. The separate worker image stays for Compose and CI.
- **Hosted entry.** `apps/api/src/hosted.ts` starts the API and the ping worker in one process and shuts both down on SIGTERM. No heartbeat, no simulation loop. BullMQ keeps its default options.
- **Connections.** The API uses Neon's pooled URL; migrations and the seed use the direct URL. Render sets `PORT`, which the env schema already reads.
- **Release (3.3).** On a push to master once CI passes, in one workflow with `concurrency: release` and no cancelling: build and push `ghcr.io/<owner>/relay-api:<sha>`; run migrations from it; call the Render deploy hook with `imgURL` set to that tag; poll the API until `/health` reports the new `RELEASE` and `/ready` is ok (10 minutes at most); then deploy the web app (a Vercel deploy hook, if 3.4 confirms it works with automatic Git deploys off; otherwise Vercel's Git integration, which means web changes must also work with the previous API). Every migration must work with the previous release.
- **Secrets and settings.** None in git (invariant 9). Render: `DATABASE_URL` (pooled), `REDIS_URL` (Key Value internal), `WEB_ORIGIN` (the Vercel production URL), `BETTER_AUTH_SECRET` (generated once, at least 32 characters). GitHub, in a `production` environment: `DATABASE_URL_DIRECT`, `BETTER_AUTH_SECRET` (the same value as Render's), `RENDER_DEPLOY_HOOK_URL`, `VERCEL_DEPLOY_HOOK_URL`, and the public `API_URL` as a variable. Vercel: `API_ORIGIN` (the Render URL) at build time. Image pushes use the workflow's `GITHUB_TOKEN` with `packages: write`. CI keeps using no secrets.
- **Cold starts (3.5).** The web app never sleeps. Before a signed-in screen, the client calls `/api/health` with a 5 s timeout. While that fails, times out or returns something other than our JSON (Render's loading page), it shows "Waking up the demo server" and tries again every 3 s, for up to 2 minutes, then offers a retry. That first request is what wakes Render. Nothing keeps the API awake: PRODUCT.md accepts that it sleeps.
- **Nightly reset (3.6).** As in N1, at 03:17 Europe/London. The seed gets its own env schema (only `DATABASE_URL` and `BETTER_AUTH_SECRET`), so no placeholder `REDIS_URL` or `WEB_ORIGIN` is passed. When the demo account exists with another password (the secret was rotated), the reset deletes the demo organisation and its user and seeds again, instead of failing.
- **Dependencies.** None new. Docker, GHCR and the GitHub Actions used here are allowed by ADR 0001; `docker run` and `curl` run on the runner and are not project dependencies.

Layout: one new file, `apps/api/src/hosted.ts`, and two new workflows, `.github/workflows/release.yml` (3.3) and `.github/workflows/nightly.yml` (3.6). The Gate does not change. 3.1a applies the image and entry point changes, 3.3 and 3.6 add the workflows.

## Consequences

- Easier: one image, one process and one region hosted. Migrations and the reseed never run inside the sleeping API.
- Easier: the Redis command budget is gone as a risk, and the hosted worker runs with the same options as the local one.
- Harder: every migration must be backward compatible with the release before it. A destructive change (dropping or renaming a column) takes two releases.
- Harder: `BETTER_AUTH_SECRET` lives in Render and in GitHub. Rotating it means changing both, then running the nightly workflow by hand.
- Watch: the scheduled reset stops after 60 days without repository activity. Once the build is finished, the owner re-enables it from the Actions tab when that happens; the README says so (9.3).
- Watch: Neon's 1 GB. Each reseed rewrites about 56 MB; the vacuum keeps the dead tuples from piling up. Organisations made by sign-up are never removed. Whether the reset should also delete old sign-up organisations is the owner's call, not decided here.
- Watch: Render's 5 GB bandwidth and 750 hours. A sleeping API uses neither; a busy week of recruiters would be the risk.
- Watch: Valkey. If BullMQ misbehaves on Render's Valkey 8 in 3.3, switch to R1 (Upstash with `drainDelay: 60`, `stalledInterval: 300000`). That is an env change plus the worker options.
- Watch: the first request after a sleep goes through Vercel's 120 s wait. If Render's loading page comes back through the rewrite as a 200 with HTML, 3.5 has to treat any non-JSON answer as "waking".
- Back out: W1 to W2 means adding a supervisor and keeping both entry points; M1 to M2 means calling `runMigrations` at startup; N1 to N3 means changing one workflow step; Render to another free container host needs a new ADR that re-checks its card rule.
