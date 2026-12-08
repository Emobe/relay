# Relay: Roadmap

Numbered items in build order. /next picks the first item that docs/STATUS.md doesn't show as done.

Markers:
- **(you)**: the owner does this, not Claude. /step asks the owner whether it is done.
- **(ADR first)**: needs an Accepted ADR before any code. Run /adr with the number.
- **(pending ADR NNNN)**: added by /adr; waits until that ADR is Accepted.
- **(deferred)**: skipped by /next and /audit.

## Rules for every step

1. One item is one branch (step/<number>-<short-name>) and one PR. Claude never merges, except into an integration branch while NEXT.md says `Stacking: on`.
2. Done means the owner tested it and said "I approve".
3. The invariants in CLAUDE.md hold for every item. An item that touches data, auth, hosting or the runtime says how.
4. Any change to schema or data access comes with integration tests against real Postgres in the same branch. A new org-scoped endpoint includes a tenant isolation test.
5. A new dependency, hosted service, or runtime change needs an Accepted ADR that covers it. If none does, stop and go to "Blocked on an ADR".
6. Every item ends with a Verify list the owner can run in a browser against the local stack.
7. Each layer is proven by one small, real thing (a test, an endpoint, a visible status), never by placeholder logic.
8. If an item is too big for one branch, split it (for example 4.7a, 4.7b) before coding.

## Phase 0: Running skeleton

Every layer runs and is connected, doing one trivial thing each. No domain code.

- 0.1 (ADR first) Stack, repo layout and hosting. Choose everything PRODUCT.md leaves open: API framework, ORM or query layer, auth library, queue, realtime transport, map library and tile source, monorepo tooling, lint, format and test tools, and the free host for each part. Weigh job relevance as one criterion. Test that next build, next start and a Docker image of Next.js work on Bun, and record what was tested. Check each host's current free terms and card requirements.
- 0.2 (you) Review ADR 0001 and set it to Accepted, or reject it. Install Docker with Compose and Buildx, and check `bun --version` matches the version the ADR pins. Create the public GitHub repo.
- 0.3 Monorepo scaffold: workspaces, task runner, shared TypeScript, lint and format configs, root scripts, .gitignore, .env.example, README stub. Empty apps and packages per the ADR layout. Replace the Gate in CLAUDE.md with the real commands.
- 0.4 Environment loader in the shared package: validates at startup, exits with a clear message. Used by every app. Unit tested.
- 0.5 Local infrastructure in Docker Compose: Postgres with PostGIS and Redis, with healthchecks.
- 0.6 Database package: tooling, connection helper, migrations, first migration enabling PostGIS, a test helper that runs each test in a rolled-back transaction, and a test confirming PostGIS against real Postgres.
- 0.7 API: liveness, and readiness that checks the database and Redis. OpenAPI generated from route schemas with a docs viewer. Tests for both endpoints.
- 0.8 Web shell: Next.js 16 on Bun with Tailwind, shadcn/ui and TanStack Query. Sidebar layout with placeholder links to the eight screens. Rewrite from /api to the API so cookies stay first-party. A status page showing API readiness.
- 0.9 Worker and queue: one ping job. The API enqueues it, the worker handles it, and the status page shows it completed. Round-trip test.
- 0.10 Realtime: one channel with a heartbeat every few seconds, shown arriving on the status page.
- 0.11 Blank map centred on Leeds with the chosen library and free tiles, on its own page.
- 0.12 Dockerfiles per deployable app (linux/amd64) and a Compose profile running the whole stack. The status page is all green when it comes up.
- 0.13 CI: install, lint, typecheck, test against real Postgres and Redis, and build every Docker image.
- 0.14 Decision notes in docs/decisions or the ADRs, covering Next.js on Bun and how to switch to Node if it breaks. README run instructions.

## Phase 1: Auth and tenancy

- 1.1 (ADR first) Auth and tenancy: how sessions work between web and API, how organisations and roles are stored, and how org scoping is enforced (repository layer now, Row Level Security later or now).
- 1.2 Auth in the API: sign-up creates an organisation and makes the user its admin, sign-in, sign-out, current user endpoint. Tests.
- 1.3 Web sign-up and sign-in pages, signed-in layout, sign-out, redirect when signed out.
- 1.4 Org-scoped data access helper and the tenant isolation test pattern every later endpoint copies.
- 1.5 Role checks on the server (admin, dispatcher) with tests.
- 1.6 One role: remove the admin and dispatcher split. Everyone who signs in is a dispatcher, the ping routes need only a session, and the role checks, the role in API responses and the role helpers go. The member role column stays, fixed to dispatcher, because Better Auth requires it. Tests.
- 1.7 "Try the demo as a dispatcher" button signing into a seeded demo account.

## Phase 2: Domain model and seed

- 2.1 Job state machine in the shared package: transitions, unassign, required failure reason, and which actions a dispatcher may take versus the system. Every allowed and refused move tested.
- 2.2 Schema: depots (PostGIS point), drivers, vehicles, shifts.
- 2.3 Schema: jobs (service, window, location, driver, scheduled stop time, tracking token, proof of delivery) and job events (actor is a user or "system"), with constraints and indexes.
- 2.4 (you) Draw 12 van routes around Leeds on geojson.io (10 to 20 points each) and save them where item 2.5 says. Ask Claude for a rough first draft if you'd rather edit than draw.
- 2.5 Seed: Northline org, depot, drivers, vans, shifts, about 250 jobs today (most assigned, with scheduled stop times) and 90 days of history, deterministic, past histories built through the state machine.
- 2.6 Test factories for every table, with overrides.

## Phase 3: First deploy

- 3.1 (ADR first) Deployment: re-check each host's current free terms and card rules, the API and worker sharing one container when hosted, secrets, migrations on release, cold start handling, nightly demo reset.
- 3.1a (pending ADR 0004) Hosted image and entry point: the API image also carries apps/worker and packages/sim (source and data), is tagged with the commit SHA and reports it as `RELEASE` on `/health`; `apps/api/src/hosted.ts` runs the API and the ping worker in one process, with no heartbeat. The seed gets its own env schema (`DATABASE_URL`, `BETTER_AUTH_SECRET`). Tests.
- 3.2 (you) Create the host accounts without a card and add the secrets to GitHub and the hosts.
- 3.3 Release workflow: build and push images, run migrations, deploy the API, wait for readiness.
- 3.4 Deploy the web app with the rewrite pointing at the hosted API. Confirm sign-in works on the live URL.
- 3.5 "Waking up the demo server" screen while the API cold starts.
- 3.6 Nightly workflow reseeding the demo org with today's date.

## Phase 4: Simulation

- 4.1 (ADR first) Simulation design: how stop times are scheduled, how outcomes and delays are chosen deterministically, how the API catches up on request when hosted (and how two requests are kept from doing it twice), how the worker advances it locally, and the time speed setting.
- 4.2 Pure simulation core: given a van's shift, its stops and a time, which jobs should now be picked up, in transit, delivered or failed, with reasons and proof. Deterministic. Unit tested, including a delayed van and a long stop.
- 4.3 positionAt in the same pure package: position and heading from a route and a time. Unit tested.
- 4.4 Apply the simulation: advance an org to a given time, every change through the state machine with "system" as the actor and an event in the same transaction. Running it twice for the same time changes nothing. Integration tested.
- 4.5 Hosted catch-up: the API advances the org to now on request, at most once every 30 seconds, guarded against two requests at once.
- 4.6 Local runner: the worker advances the simulation every few seconds, at the configured speed, and publishes changes over the realtime channel.
- 4.7 (pending ADR 0005) Seed from the core: past days' outcomes, times, failure reasons and proof come from the simulation core; today and tomorrow are seeded and left assigned; the seed writes the org's simulation clock at speed 1. Tests.

## Phase 5: Jobs and dispatch

- 5.1 List jobs: filter by status, driver, date and search text, cursor pagination.
- 5.2 Get one job with its events and proof of delivery.
- 5.3 Dispatcher actions: assign, unassign and cancel through the state machine, 409 on a refused move, idempotency key. Assigning schedules the job at the end of the van's remaining stops.
- 5.4 Create a job.
- 5.5 "New orders": generate a batch of fake same-day orders for the org, unassigned.
- 5.6 Suggested drivers: 3 nearest available, using PostGIS.
- 5.7 Dispatch board: columns, today filter, search, jobs moving between columns as the simulation runs.
- 5.8 Drag a job onto a driver: optimistic update, rollback on refusal.
- 5.9 "New orders" button and create-job form on the board.
- 5.10 Job page: timeline, dispatcher actions, proof of delivery.

## Phase 6: Live map

- 6.1 Vehicles endpoint returning each van on shift with its computed position and status.
- 6.2 Vans on the map as one layer, coloured by status, rotated by heading, gliding between updates.
- 6.3 Van panel: driver, next 3 stops with ETAs, today's progress.
- 6.4 Live updates over the realtime channel locally, polling when hosted, behind one hook per kind of data.
- 6.5 Reconnect with backoff, then catch up.

## Phase 7: Driver view and exceptions

- 7.1 Driver route endpoint: one driver's stops for today, in order.
- 7.2 Read-only driver view: pick a driver, mobile layout, stops ticking off as the simulation runs.
- 7.3 Exception rules: late risk, long stop, failed delivery, raised as the simulation advances.
- 7.4 Exceptions endpoints: list, acknowledge, resolve.
- 7.5 Exceptions feed, updating live, linking to the van or job.

## Phase 8: Tracking and analytics

- 8.1 Public tracking endpoint: limited fields, rate limited, a test proving it leaks nothing.
- 8.2 Tracking page rendered on the server with a client fallback, map once 5 stops or fewer away.
- 8.3 Nightly rollup job into daily stats.
- 8.4 Analytics endpoints for a date range.
- 8.5 Analytics screen with charts and a driver table.

## Phase 9: Polish and present

- 9.1 End-to-end tests in CI: sign in, bring in new orders, assign one, watch the simulation deliver it on the board, the job page and the tracking page.
- 9.2 Accessibility checks on each main screen.
- 9.3 README: description, GIF, live link, architecture, stack, run instructions, testing, what's simulated and why.
- 9.4 (you) Record the GIF, pin the repo, post the live link.

## Backlog (deferred)

- 10.1 (deferred) Webhooks with signed payloads, retries and replay
- 10.2 (deferred) Day replay on the map
- 10.3 (deferred) CSV export and a scheduled daily report email
- 10.4 (deferred) Audit log of dispatcher changes
- 10.5 (deferred) Load test with results in the README
- 10.6 (deferred) Tracing across web, API and worker
- 10.7 (deferred) Postgres Row Level Security as a second tenancy guard
- 10.8 (deferred) Component docs published to GitHub Pages
- 10.9 (deferred) Infrastructure as code for an AWS deployment
- 10.10 (deferred) Simulation controls for dispatchers: speed up time, inject a delay, force a failure
