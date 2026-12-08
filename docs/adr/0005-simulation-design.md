# 0005: Simulation design

Status: Accepted
Date: 2026-12-08
Roadmap: 4.1
Supersedes: none

## Context

PRODUCT.md ("How the simulation works") fixes the shape: every assigned job has a scheduled stop time; when the clock passes it the job is picked up at the depot at the start of the shift, goes in transit, then is delivered or failed; about 6% fail with a reason; deliveries get a fake recipient and signature; outcomes come from the job, a fixed seed and the time; some delays are built in (a slow van, a long stop); the simulation never assigns; assigning schedules a job at the end of the van's remaining stops; every change goes through the state machine with "system" as the actor and writes an event; hosted, the API catches up on request in one pass, guarded against two requests; locally the worker advances it every few seconds and pushes changes in realtime, with the same code; locally a speed setting runs time faster. Steering controls (speed up from the UI, inject a delay, force a failure) are out of scope (backlog 10.10).

Invariants that bind here: 2 (tenancy), 4 (state machine and event in one transaction), 5 (deterministic, never assigns, running twice changes nothing), 6 (Redis is a queue and pub/sub only), 8 (no org_id in responses). This ADR leaves PRODUCT.md as it is.

### The code today

- `@relay/shared/jobs`: `transition(status, action, actor)`. The system picks up (from assigned), starts delivery (picked_up), delivers or fails (in_transit). Dispatchers assign, unassign (assigned only) and cancel (created or assigned only), so once a job is picked up no dispatcher can take it off its van.
- `job` has `scheduled_stop_at`, `driver_id` and `day` (tied to the driver's shift that day by `job_shift_fk`), proof columns, and a partial index `job_due_idx` on `scheduled_stop_at` for assigned, picked up and in transit jobs, "the simulation's catch-up". `job_event.occurred_at` has no default, so the simulation can write the simulated time.
- The seed (`packages/db/src/seed/plan.ts`): 12 vans with 8 hour shifts starting from 00:00 to 16:00 Leeds time; 45 minutes loading, a 30 minute drive back; stops spread evenly between them in route order. Past days end delivered or failed, chosen from one random stream per day, with the pick up at shift start, start of delivery at the previous stop's time and the outcome at the stop time. Today's jobs are left assigned. The randomness is Mulberry32 keyed by a string (`createRandom`), seed `northline-couriers`. STATUS.md records the schedule and outcome choice as stand-ins until this ADR.
- Job ids are random uuids and the seed deletes and rewrites the org every night, so ids change daily and differ between local and hosted. References (`NL-20261208-0001`) are the same in both and unique per org.
- `@relay/sim/routes`: `loadRoutes`, `pointAlong(route, fraction)`, `metresBetween`. One route exists (4.3 km); all 12 vans share it until the other 11 are drawn.
- Realtime: the worker publishes a heartbeat on one system-wide channel, `relay:system`; the API holds one subscriber and fans out to every `/events` stream. STATUS.md notes it must move to per-org channels with a tenant isolation test once job changes flow.
- Hosted (ADR 0004 W1): the API and the ping worker share one process on Render's 0.1 CPU, with no simulation loop. The API reaches Neon through its pooled (PgBouncer, transaction mode) URL.

### What was run (2026-12-08)

`planSeed` for 2026-12-08 with the saved route, run with Bun on this machine from a throwaway script (deleted afterwards):

- The whole 91 day plan took 215 ms (22,713 jobs). Today: 250 jobs, 209 on a van, 11 to 26 stops per van, 15 to 37 minutes between planned stops.
- Work a first visit would find, if nothing had advanced since the seed:

| Leeds time | Vans on shift | Jobs to pick up | Stops passed |
| --- | --- | --- | --- |
| 03:17 | 3 | 62 | 12 |
| 09:17 | 6 | 126 | 76 |
| 15:17 | 5 | 190 | 141 |
| 21:17 | 2 | 209 | 201 |

So the largest catch-up of the day is about 600 transitions (pick up, start delivery, outcome for about 200 jobs) and as many events. Not measured: how long that takes on Render's 0.1 CPU against Neon.

### Database facts

- Postgres: a row locked `FOR UPDATE` cannot be "locked, modified or deleted by other transactions until the current transaction ends"; other `SELECT FOR UPDATE` calls "will be blocked until the current transaction ends". Transaction-level advisory locks "are automatically released at the end of the transaction" ([explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)). `SKIP LOCKED` skips rows it cannot lock at once; `NOWAIT` errors instead of waiting ([SELECT](https://www.postgresql.org/docs/current/sql-select.html), read through a summary because the fetched page was cut off before that section).
- Neon's pooler runs PgBouncer in transaction mode and does not support `SET`/`RESET`, `LISTEN`/`NOTIFY`, SQL `PREPARE`, `WITH HOLD` cursors and session-level advisory locks; a server connection "returns to the pool after each transaction completes" ([Neon connection pooling](https://neon.com/docs/connect/connection-pooling)). PgBouncer's table lists session-level advisory locks as "Never" in transaction pooling and has no row for transaction-level locks ([PgBouncer features](https://www.pgbouncer.org/features.html)). Neither page mentions row locks. Because a row lock lives and dies inside one transaction, which transaction pooling keeps on one server connection, it should work through the pooler. **Unverified** on Neon; 4.5 checks it there.

### Not verified

The catch-up's duration on Render and Neon; row locks through Neon's pooler. 4.5 measures both on the hosted demo.

## Options

### Stop times and delays

#### Option T1: The stored stop time is the plan; actual times are derived (recommended)
`scheduled_stop_at` stays what the dispatcher and customer were promised. A pure function in packages/sim works out each van's actual day from its shift and its stops in planned order: a van never arrives early, a slow van's legs take longer, a long stop holds the van, and lateness carries forward to the stops after it. Pros: nothing new is stored; an on-time van matches its plan to the minute; planned against actual is exactly what exception rules (7.3) and ETAs (6.3) need; the times are stable because a running van's stop list only grows at the end (see Decision). Cons: every catch-up computes the whole van's day, not just one job (cheap: at most 26 stops a van). Cost: $0.

#### Option T2: Store actual times when a job is assigned
Columns for planned and actual arrival, filled when a job is scheduled. Pros: reading a job's actual time is one column. Cons: actual times depend on every earlier stop on the van, so an unassign or an appended stop means rewriting other jobs' rows; more columns and a migration for something a function gives for free. Cost: $0.

#### Option T3: Each job gets its own random delay
Each stop is late by its own random amount, with no carry-over. Pros: simplest. Cons: a slow van does not make its later stops late and a long stop holds nothing up, so the exceptions feed shows noise rather than the cause and effect PRODUCT.md asks for. Cost: $0.

### What outcomes are keyed on

#### Option K1: The job's reference and a fixed seed (recommended)
Outcome, failure reason, proof and long stops come from `createRandom("<seed>:<reference>")`; a van's pace for the day from `"<seed>:<registration>:<day>"`. Pros: references are the same locally and hosted and across nightly reseeds, so the same job always ends the same way, as PRODUCT.md says. Cons: two orgs with the same reference get the same outcome, which nobody can see. Cost: $0.

#### Option K2: The job's id
Pros: unique everywhere. Cons: ids are random and rewritten every night, so a job's outcome would differ between local and hosted and from one day to the next, breaking PRODUCT.md's rule. Cost: $0.

### Guarding the catch-up

#### Option G1: A per-org clock row locked for the length of the catch-up (recommended)
A new org-scoped table `sim_clock` holds the org's simulated clock and when it was last advanced. The catch-up runs in one transaction that starts by locking that row (`select … for update`). A second request waits for the first to commit, sees the clock was advanced moments ago and does nothing. Each job update is also conditional on the status it was read in (`where status = <from>`), so even a missed lock cannot write a transition twice. Pros: plain Postgres, works whether the caller is the API or the worker, survives restarts, and the row doubles as the home of the speed setting; row locks are transaction-scoped, which transaction pooling allows. Cons: a table and migration; a waiting request holds a pooled connection for as long as the first catch-up takes. Cost: $0.

#### Option G2: A transaction-level advisory lock and an in-memory throttle
`pg_try_advisory_xact_lock(<org hash>)` at the start of the catch-up, and "last caught up" per org kept in memory. Pros: no table. Cons: the 30 second throttle is lost on every cold start and is per process; an org uuid must be hashed into a 64-bit key, so two orgs can collide; nowhere to keep the speed setting, so the clock problem below needs its own answer. Cost: $0.

#### Option G3: A BullMQ job per org, deduplicated by job id
The API enqueues `catch-up:<org>:<30 s slot>` and waits for the in-process worker to finish it. Pros: uses the queue. Cons: the request waits on queue events (another Redis connection); the dedupe is lost when Render's Key Value restarts, so a database guard is still needed; a Redis lock or throttle edges towards Redis as a source of truth (invariant 6). Cost: $0.

### Clock and speed

#### Option C1: A per-org clock with an anchor and a speed (recommended)
`sim_clock` stores an anchor (a simulated instant and the wall instant it was taken) and a speed. Simulated now = anchor_sim + (wall now - anchor_wall) x speed. Hosted the speed is always 1 and the anchor is the seed's time, so simulated now is the wall clock. Locally the worker sets the speed from `SIM_SPEED`, re-anchoring at the current simulated time so the clock never jumps or goes back. The API and the worker read the same function, so the board, the map and the worker always agree on the time. Pros: one source of time per org; a speed change is continuous; no clock is held in Redis or memory. Cons: everything that asks "what time is it" for an org (today's date on the board, ETAs, van positions) must ask the clock, not `new Date()`. Cost: $0.

#### Option C2: Speed only inside the worker
The worker runs a faster clock in memory; the API uses the wall clock. Pros: nothing stored. Cons: at speed 10 the worker's jobs are hours ahead of the API's van positions and "today"; a worker restart loses its clock and could go back in time, rewriting nothing but leaving the map wrong. Cost: $0.

## Decision

Recommendation: T1, K1, G1 and C1. The rest of the design follows from them.

T1 keeps the stored data as the plan and puts all motion in one pure function, which is what PRODUCT.md means by "a pure function of its route and the current time" and what 7.3 needs. K1 is the only key PRODUCT.md's "same job always ends the same way, locally and hosted" allows. G1 and C1 share one row, so the guard, the throttle and the speed setting live in Postgres, not in Redis or memory (invariant 6). Job relevance played a part: a pure, deterministic core tested apart from the database, and idempotent catch-up guarded by row locks and conditional updates, are the kind of design questions interviews ask about.

### The model (4.2, pure, in packages/sim)

- **Inputs.** A van's shift (start, end, registration, day), its stops in planned order (reference, location, scheduled stop time, the time it was assigned), the seed and a time. No database, no clock.
- **A van's day.** Loading ends 45 minutes after the shift starts. Each planned gap between stops includes a nominal stop of 3 minutes. Arrival at a stop = the later of its planned time and the departure from the previous stop plus the planned leg (gap minus 3 minutes) times the van's pace. Departure = arrival plus the stop's dwell. An on-time van with nominal stops therefore arrives exactly on plan. Lateness carries forward and is only absorbed where the plan has slack.
- **Delays.** About one van-day in six runs slow, its legs taking 1.25 to 1.5 times as long (about two slow vans a day). About 3% of stops are long stops, 15 to 30 minutes instead of 3. These are starting values; 4.2 may tune the numbers as constants in packages/sim without a new ADR, as long as the structure holds.
- **Transitions and their times.** Picked up at the shift start, or at the time it was assigned if that was later (a job assigned mid-shift; PRODUCT.md's "at the start of the shift" cannot apply to it, so this is the nearest reading). In transit when the van leaves the previous stop (or the depot, for the first). Delivered or failed when the van leaves the stop. So a van on the road has exactly one job in transit, and the times are those written as `occurred_at`.
- **Outcomes.** From `createRandom("<seed>:<reference>")`: 6% fail, the reason weighted 60% no one home, 25% access problem, 15% refused (the seed's current weights); a delivery's recipient is the customer 70% of the time, otherwise a fake person, with a placeholder signature. The fake name and signature helpers move from packages/db's seed into packages/sim. The seed is a public constant in packages/sim (`northline-couriers`, as today).
- **What it returns.** For each stop: planned time, arrival, departure, outcome and the transitions due by the given time. 4.3's `positionAt` uses the same timeline: the van moves along its route between the points nearest its previous and next stops while travelling, and waits at a stop while it dwells. 7.3 reads lateness and long stops from it.
- **Stability.** Dispatchers can only unassign or cancel before pickup, and pickup happens at the shift start, so once a shift has started its stop list only grows at the end. Appended stops never move earlier ones, and a computed time never changes after it has been written.

### Scheduling (5.3 and the seed)

- The seed keeps its plan: even spacing in route order between loading and the drive back.
- Assigning a job places it at the end of the van's remaining stops: its planned time is the later of the van's last planned stop that day and the org's simulated now, plus that van's average planned gap for the day (20 minutes for a van with no stops yet). If that would fall after the shift's end minus the 30 minute drive back, or the shift has ended, the assignment is refused with a 409. 5.3 names the code.

### Applying it (4.4, packages/db)

- `sim_clock`: one row per org (`org_id` primary key, cascading from `organization`): the anchor (simulated and wall instants), the speed (an integer from 1 to 60), how far the org has been advanced and when. Created by the seed with speed 1, or on first use for any other org. 4.4 adds the table, its migration and its tests.
- `advanceOrg(db, orgId, { minIntervalMs })`, in one transaction: lock the org's clock row; if it was advanced less than `minIntervalMs` ago (wall time), stop; otherwise take the simulated now, load the shifts that have started by then and have jobs still assigned, picked up or in transit, with all their stops; run the core; check every due move with `transition()` as "system"; write the job updates (each conditional on the status it was read in) and the events with the core's times, set-based rather than one round trip per job; move the clock on; commit. It returns what changed, per job: id, new status and time. Running it again for the same time changes nothing, because the moves are chosen from each job's current status.

### Hosted catch-up (4.5, apps/api)

A middleware on every org-scoped route that reads simulation data, and on the public tracking route (8.1) for the token's org, calls `advanceOrg` with `minIntervalMs: 30000` before the handler. An in-process map of when each org was last caught up skips the database round trip within those 30 seconds. If the catch-up fails, it is logged and the request is served from what is stored, so a slow or failed catch-up never takes a screen down. It runs locally too, where the worker keeps the clock fresh and it is normally a no-op, so there is one code path. 4.5 measures its time on the hosted demo after a night asleep.

### Local runner (4.6, apps/worker)

- A timer every 3 seconds, like the heartbeat, advances every org that has a clock, with `minIntervalMs: 0`. The row lock makes two workers safe. A BullMQ job scheduler was considered; Compose Redis does not persist, so the schedule would vanish on a Redis restart until the worker restarts, for no gain over a timer guarded by the database.
- `SIM_SPEED` (integer 1 to 60, default 1) is a worker variable, validated by the env loader. At start and on each tick, a clock whose speed differs from `SIM_SPEED` is re-anchored at its current simulated time with the new speed. Only the local worker sets it; the hosted entry has no runner (ADR 0004), so hosted clocks stay at 1. A reseed puts the clock back to the wall clock at speed 1.
- Changes are published per org on `relay:org:<orgId>` as `{ event: "jobs", data: { simulatedAt, jobs: [{ id, status }] } }`. The API subscribes to the pattern `relay:org:*` and sends each message only to that org's open streams, so the org id stays in the channel name and never in a payload (invariant 8). The heartbeat stays on `relay:system`. 4.6 adds the tenant isolation test for `/events`.

### The seed (new item 4.7)

Past days come from the core: run each van's day to its end and write the transitions, times, failure reasons and proof it gives, through `buildHistory` as now. Today's and tomorrow's jobs are left assigned; the first advance moves them on to the right point. Seeding tomorrow as well closes the gap between Leeds midnight and the 03:17 reset, when today has no shifts and the hosted map would be empty. Because the outcome is keyed on the reference, a job ends the same way whether the reset or the catch-up reaches it first. The seed writes the org's clock (anchor now, speed 1).

### Dependencies and layout

No new dependency. packages/sim gains `@relay/shared` as a workspace dependency (for the state machine's types and `transition`). New files sit in the existing workspaces (packages/sim, packages/db, apps/api, apps/worker); the layout and the Gate do not change. Roadmap: 4.2 to 4.6 build this as written; 4.7 is added for the seed.

## Consequences

- Easier: one pure, tested function decides everything the simulation does; the database code only applies it. The worker and a hosted request run the same `advanceOrg`, so local and hosted agree.
- Easier: exceptions (7.3), ETAs (6.3), the driver view (7.2) and tracking's "stops away" (8.2) all read the same timeline.
- Harder: every "now" for an org must come from its clock (board's today, ETAs, positions). A stray `new Date()` shows the wrong state at speed above 1. 4.4 exports one helper for it.
- Harder: a catch-up after a long sleep runs in a user's request, about 600 transitions at worst on 0.1 CPU. Watch the 4.5 measurement; if it is too slow, cap each pass (oldest first) and let the next request carry on, which the 30 second rule already allows.
- Watch: with one route, all 12 vans crawl 4.3 km over about 6.75 hours. That is a route data issue, solved when the other 11 routes are drawn, not a model issue.
- Watch: the hosted demo looks busy at night only as far as the staggered shifts allow (2 to 6 vans on shift at any hour, measured above). PRODUCT.md's "a working day in progress" wording stays the owner's call.
- Back out: T1 to T3 is a change inside packages/sim; G1 to G2 removes the lock from `advanceOrg` and the table once nothing else uses it; C1 to C2 is a worker-only clock. Each stays behind `advanceOrg` and the core, so callers do not change.
