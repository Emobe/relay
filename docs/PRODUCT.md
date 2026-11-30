# Relay: Product

This is the scope Claude Code must not contradict. If a request or an ADR conflicts with it, stop and ask the owner.

## Overview

Relay is a delivery operations platform for a fictional Leeds courier, Northline Couriers. It is a simulation, not live tracking. Vans drive their routes and jobs get picked up, delivered or failed on their own, driven by the clock. Nobody signs in as a driver. Dispatchers watch it happen, bring in new orders, assign them and handle problems. A read-only driver view and a public tracking page show the same simulation from other angles.

It is a portfolio project. All data is fake and it doesn't need to be a real product. It needs to show, convincingly, that the owner can build every layer of a full-stack system. Recruiters look at the README and the live demo. Developers clone it and read the code.

## The fictional company

- One depot in Leeds, 12 vans, 12 drivers, 3 dispatchers, 1 admin
- About 250 deliveries a day across LS postcodes
- Two services: Standard (AM or PM window) and Same-day (2 hour window)
- Signed-in roles: admin and dispatcher. Drivers are simulated records, not users. Customers use the public tracking page.

## Fixed by the owner

These are not open to an ADR unless the owner reopens them.
- Hosting is entirely free, with no card required. The hosted API will sleep when idle, so the app must cope with cold starts.
- One monorepo with the web app, the API, a background worker and shared packages.
- TypeScript in strict mode everywhere.
- Web: Next.js 16 (App Router), React, Tailwind, shadcn/ui, TanStack Query. Next renders and routes only. Signed-in screens are client components. Only the public tracking page renders on the server, with a client-side fallback.
- Bun is the runtime and package manager everywhere, including Next.js in production. Next.js on Bun is not officially supported; that risk is accepted and documented.
- Docker is visible: a Dockerfile per deployable app and a Compose setup that runs the whole stack with one command.
- Postgres with PostGIS.
- CI on GitHub Actions. The repo is public.
- No AI features.

Everything else (API framework, ORM, auth library, queue, realtime transport, map library and tiles, test tools, hosts) is decided in ADRs.

## How the simulation works

- Each van has a route drawn by hand: a line of 10 to 20 points around Leeds that roughly follows real streets. No routing engine. A van's position is a pure function of its route and the current time. Nothing stores a GPS stream.
- Every assigned job has a scheduled stop time on its van's day. When the clock passes that time, the simulation moves the job on: picked up at the depot at the start of the shift, in transit, then delivered or failed. About 6% fail, with a reason (no one home, access problem, refused). Deliveries get a fake recipient name and a placeholder signature as proof.
- Outcomes are deterministic: they come from the job, a fixed seed and the time, so the same job always ends the same way, locally and hosted.
- Some delays are built in on purpose (a slow van, a long stop) so exceptions have something to catch.
- The simulation never assigns jobs. Unassigned jobs wait for a dispatcher. Assigning one schedules it at the end of that van's remaining stops.
- Every change the simulation makes goes through the job state machine and writes a job event, with "system" as the actor.
- Hosted, nothing runs in the background because the free API sleeps. When anyone loads the app, the API catches the simulation up to now in one pass, guarded so two requests can't do it twice. Locally, the worker advances it every few seconds and pushes changes in realtime. Both use the same code.
- A seed script creates the company, its drivers and vans, about 250 jobs for today (most already assigned) and 90 days of history, deterministically. The hosted demo is reseeded nightly with today's date, so it always looks like a working day in progress.
- Locally, a speed setting can run time faster, for recording the demo.

## MVP screens

Each is done when every point under it holds.

1. Sign-in and organisation
   - Email and password sign-in, plus a "Try the demo as a dispatcher" button
   - Sign-up creates an organisation and makes the user its admin
   - Admin can invite a dispatcher
   - Roles enforced on the server: dispatchers can't manage members
   - A user in org A gets a 404 for any record in org B
2. Live map
   - Every van on shift at its current position, coloured by status (on time, at risk, stopped, at depot)
   - Vans glide between updates instead of jumping
   - Clicking a van opens a panel: driver, next 3 stops with ETAs, today's progress
3. Dispatch board
   - Columns for unassigned, assigned, in transit, delivered, failed; today by default
   - Jobs move between columns on their own as the simulation runs
   - A "New orders" button brings in a batch of fake same-day orders, unassigned
   - Create a single job from a form
   - Drag a job onto a driver to assign it; the change shows at once and rolls back if the API refuses. Unassign and cancel before pickup.
   - "Suggest driver" lists the 3 nearest available drivers
   - Search by reference, postcode or customer name
4. Job page
   - Timeline of every event with time and who did it (a dispatcher or the system)
   - Proof of delivery when present: recipient name and signature
   - Only the actions a dispatcher is allowed to take are shown
5. Exceptions feed
   - Open exceptions by severity, newest first, appearing live
   - Acknowledge and resolve, each recorded with who and when
   - Types: late risk, long stop, failed delivery
6. Driver view (read-only, mobile layout)
   - Pick a driver and see their stops for today in order, with address, window and status
   - Stops tick off as the simulation completes them
   - No driver sign-in and no actions
7. Public tracking page at /track/<token>, no sign-in
   - Shows status, delivery window, stops away, and the van on a map once it is 5 stops or fewer away
   - Reveals no other customer's data, and is rate limited
8. Analytics
   - On-time rate, deliveries per hour, failure reasons and a driver table for a date range
   - 90 days load in under a second

## Domain rules

- Job statuses: created, assigned, picked_up, in_transit, delivered, failed, cancelled. Unassign returns assigned to created. A failed job needs a reason.
- Dispatchers can assign, unassign and cancel. Pick up, start delivery, deliver and fail are done only by the simulation.
- The state machine lives in a shared package used by the API, the worker and the web app.
- Job events are append-only. The job row is the current state; events are the history.
- Multi-tenant from the start. Tenant isolation must be testable.

## Not in scope

- Live tracking, driver accounts or anything a real driver would do
- Controls for steering the simulation (speed up, inject a delay, force a failure). Planned for the very end, in the backlog.
- Real payments, real GPS hardware, a native mobile app
- Route optimisation beyond "nearest available driver"
- Multiple depots
- Anything AI
