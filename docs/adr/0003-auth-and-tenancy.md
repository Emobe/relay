# 0003: Auth and tenancy

Status: Accepted
Date: 2026-12-01
Roadmap: 1.1
Supersedes: none

## Context

PRODUCT.md: email and password sign-in plus a "Try the demo as a dispatcher" button; sign-up creates an organisation and makes the user its admin; an admin invites dispatchers; roles are enforced on the server and dispatchers can't manage members; a user in org A gets a 404 for any record in org B; multi-tenant from the start and testable. Drivers and customers never sign in. Signed-in screens are client components.

CLAUDE.md invariants that bind here: 2 (every business record has org_id, every query is scoped, every org-scoped endpoint has a test proving another org gets a 404), 3 (no route handlers, server actions or database access in apps/web), 6 (Redis is never a source of truth), 7 (Bun everywhere), 8 (responses never include org_id or internal fields), 9 (no secrets in git).

ADR 0001 chose Better Auth "mounted in the API, using the Drizzle adapter" and left the Hono mount and the adapter to be checked here. ROADMAP.md already holds Row Level Security as 10.7 (deferred), "a second tenancy guard".

### The code today

- apps/api is Hono with @hono/zod-openapi on `Bun.serve`. Routes sit at the root; apps/web rewrites `/api/:path*` to the API's `/:path*`, so the browser only talks to the web origin (apps/web/next.config.ts).
- packages/db: Drizzle 0.45.4 on postgres.js 4.2.0, an empty schema.ts, `withRollback` test helper.
- `/ping`, `/ping/{id}` and `/events` have no auth (STATUS.md findings).

### Better Auth facts (docs fetched 2026-12-01, version 1.7.29 on npm, published 2026-11-28)

- Hono: mount with `app.all("/api/auth/*", (c) => auth.handler(c.req.raw))`, matching `basePath` (default `/api/auth`); read the session with `auth.api.getSession({ headers })` ([hono](https://better-auth.com/docs/integrations/hono)).
- The Drizzle adapter is now its own package, `@better-auth/drizzle-adapter`; the schema comes from `npx auth@latest generate` and is migrated with drizzle-kit ([drizzle](https://better-auth.com/docs/adapters/drizzle)). `advanced.database.generateId` accepts `"uuid"` ([options](https://better-auth.com/docs/reference/options)).
- Sessions live in the database by default, 7 day expiry, refreshed daily; an optional cookie cache keeps revoked sessions valid until it expires ([session management](https://better-auth.com/docs/concepts/session-management)). Cookies are `better-auth.session_token` (prefix configurable), httpOnly, SameSite=Lax, Secure when the base URL is https ([cookies](https://better-auth.com/docs/concepts/cookies), [security](https://better-auth.com/docs/reference/security)).
- The handler checks Origin against `trustedOrigins` (default: the base URL). Passwords use scrypt. Production throws without `BETTER_AUTH_SECRET`. **Direct `auth.api` calls skip the origin and CSRF checks** ([security](https://better-auth.com/docs/reference/security)) **and rate limiting** ([rate limit](https://better-auth.com/docs/concepts/rate-limit)). Rate limit storage can be memory, database or secondary storage.
- Organization plugin: tables `organization`, `member`, `invitation`; custom roles through `createAccessControl`; `allowUserToCreateOrganization` can be false; `sendInvitationEmail` hook; invitations expire after 48 hours ([organization](https://better-auth.com/docs/plugins/organization), partly read from a summary of a long page).
- Telemetry is off by default ([telemetry](https://better-auth.com/docs/reference/telemetry)).

### What was run

In a throwaway project in the session scratchpad (not this repo), on Bun 1.4.5, with better-auth 1.7.29, @better-auth/drizzle-adapter 1.7.29, drizzle-orm 0.45.4, postgres 4.2.0 and hono 4.13.23, against a throwaway database on the Compose Postgres (dropped afterwards):

1. `bunx auth@latest generate` (CLI 1.7.29) produced a Drizzle schema for user, session, account, verification, organization, member and invitation with uuid ids. Its timestamps are `timestamp` without time zone, `session.active_organization_id` is text while ids are uuid, and `member` has no unique (organization_id, user_id). drizzle-kit 0.31.11 pushed it cleanly. Installing the libraries added 24 packages, including kysely, jose, @noble/hashes and every Better Auth adapter (mongo, prisma, kysely, memory).
2. From a Hono route, `auth.api.signUpEmail({ ..., returnHeaders: true })` created the user and returned the session cookie; `auth.api.createOrganization({ body: { ..., userId } })` then made the org and the membership, even with `allowUserToCreateOrganization: false`. These are two separate writes.
3. **`getSession` returns `session.token` (the raw session token), `userId`, `ipAddress`, `userAgent` and `activeOrganizationId`.** The mounted `GET /get-session` returns the same object, and the mounted sign-in returns `token` in its JSON body. Exposing the handler as is would break invariant 8.
4. Through the real apps/web dev server (port 3200, `API_ORIGIN` pointed at the probe): the mounted sign-in at `/api/auth/sign-in/email` reached the API as `/auth/sign-in/email` with `basePath: "/auth"`; the probe API (port 4100) saw `Origin: http://localhost:3200`, `Host: localhost:4100` and `X-Forwarded-Host: localhost:3200`, so the browser's Origin survives the rewrite. The `Set-Cookie` came back through the rewrite and the cookie worked on the next request. A foreign Origin got `403 INVALID_ORIGIN`. A request with no Origin and no cookie was accepted. With `NODE_ENV=production`, sign-in returned 429 after three attempts in ten seconds.
5. Custom roles `admin` and `dispatcher` with `creatorRole: "admin"`: the creator became admin; the admin invited a dispatcher (`sendInvitationEmail` fired); the invitee signed up and accepted and became a dispatcher, with the active org set on their session; the dispatcher was refused inviting (`YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION`) and creating an org; a wrong password threw 401 `INVALID_EMAIL_OR_PASSWORD`.
6. Password cost: scrypt hash 58 ms and verify 42 ms on this machine; 605 ms and 495 ms in `oven/bun:1.4.5-slim` with `--cpus=0.1`, a stand-in for Render's 0.1 CPU. `Bun.password` (argon2id) was slower: 90 ms and 807 ms.
7. Read from source, not run: the Drizzle adapter has a `transaction` option (default false), and the sign-up route wraps its writes in `runWithTransaction`.

### Next.js

The docs bundled with Next 16.4.6 say Middleware is renamed Proxy and "Proxy defaults to the Node.js runtime" (`next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`). ADR 0001 records that Vercel's Bun runtime keeps routing middleware on Node. A `proxy.ts` would therefore run on Node hosted, which invariant 7 forbids without an ADR.

### Not verified

- Whether Vercel's external rewrite passes `Set-Cookie` and `Origin` through to Render as the local Next server does. 3.4 checks it on the live URL.
- Which client IP the API sees in `X-Forwarded-For` behind Vercel and Render. 3.4 checks it.
- Whether the 0.1 CPU limit in Docker matches Render's free instance.
- Row Level Security was not probed.

## Options

### Auth surface

#### Option A: Mount Better Auth's handler
`app.on(["GET", "POST"], "/auth/*", (c) => auth.handler(c.req.raw))`, with `disabledPaths` for the endpoints we don't want. The web app calls Better Auth's routes, possibly with its React client.
Pros: least code; Origin checks and rate limiting come built in; matches ADR 0001's wording. Cons: responses carry the session token, user and org ids (probe step 3), which breaks invariant 8 unless every response is rewritten; dozens of organization endpoints to disable one by one; none of it appears in our OpenAPI spec; web clients see Better Auth's error codes, not ours. Cost: free.

#### Option B: Better Auth as a library behind our own routes (recommended)
Better Auth lives in apps/api and owns password hashing, sessions, the organization tables and role checks for invitations, but its handler is never mounted. Our own @hono/zod-openapi routes (`POST /auth/sign-up`, `POST /auth/sign-in`, `POST /auth/sign-out`, `GET /me`, invitation routes in 1.6) call `auth.api.*` with `returnHeaders: true`, forward only `Set-Cookie`, and answer with our own Zod schemas.
Pros: we decide every field that leaves the API (invariant 8); auth routes sit in the same OpenAPI spec as everything else; nothing is exposed we didn't write. Cons: direct calls skip Better Auth's origin check and rate limit, so we add both: Hono's built-in `csrf()` middleware (part of hono, no new dependency) checking Origin against the web origin on every unsafe request, and a small in-memory limiter of our own on sign-in and sign-up, keyed by email and by client IP, which 8.1 can reuse for tracking. A little glue per route. Cost: free.

#### Option C: Write sessions ourselves
Our own user, session, organization and member tables, random session tokens hashed in the database, `Bun.password` for hashing, our own invitation flow.
Pros: no auth dependency and nothing hidden; every line is ours to explain. Cons: security code to write and test from scratch (token generation, timing-safe checks, session rotation, invitation expiry); `Bun.password` ties hashing to Bun, so a Node fallback would mean rehashing; drops the Better Auth choice ADR 0001 made partly for job relevance. Cost: free.

### Tenancy enforcement

#### Option S1: Repository layer now, Row Level Security later (recommended)
An auth middleware resolves the session to one member row and sets `{ userId, orgId, role }` on the request context. Org-scoped data access in packages/db takes `orgId` as a required argument and adds it to every query; route handlers never read an org id from the request. A record in another org is simply not found, so the route answers 404. Responses pass through Zod schemas that leave org_id out. 1.4 builds the helper and the tenant isolation test that every org-scoped endpoint copies. RLS stays as 10.7.
Pros: one mechanism, plain queries, easy to test with `withRollback`; the simulation and seed pass an org id like everyone else. Cons: one forgotten `where` leaks data, and only the tests catch it. Cost: free.

#### Option S2: Repository layer plus Row Level Security now
As S1, and each table gets a policy on `org_id = current_setting('app.org_id')::uuid`. Every request runs in a transaction that sets the org first; the API connects as a role without BYPASSRLS; migrations run as the owner; the simulation and seed either loop per org or use a separate bypass role.
Pros: a second guard in the database, and a skill that shows well. Cons: two database roles in Compose, CI and Neon; every request holds a transaction; the auth tables need their own rules, since sign-in has no org yet; more to get right before any domain code exists. Not probed. Cost: free (Neon Free supports roles and RLS as plain Postgres).

## Decision

Recommendation: Option B with S1.

Option A fails invariant 8 as it stands (probe step 3), and fixing that means rewriting Better Auth's responses, which is more fragile than writing the few routes we need. Option C throws away tested security code to save a dependency. Job relevance supported keeping Better Auth and keeping RLS on the roadmap as 10.7 rather than dropping it; it did not justify paying RLS's cost now.

The details:

- **Packages.** apps/api adds better-auth 1.7.29 and @better-auth/drizzle-adapter 1.7.29 (the adapter is now its own package and must be a direct dependency under Bun's isolated linker). The `auth` CLI is run once with `bunx auth@1.7.29 generate` to draft the schema and is not a dependency. apps/web adds nothing: no Better Auth client, it calls our routes with TanStack Query.
- **Tables.** user, session, account, verification, organization, member and invitation live in packages/db/src/schema, migrated by drizzle-kit like every other table. The generated draft is edited before it is committed: timestamps with time zone, a unique `member.user_id` (one organisation per user), and `organization.id` as the uuid that every business table's `org_id` references. Ids are uuids (`generateId: "uuid"`).
- **Roles.** `admin` and `dispatcher`, defined with `createAccessControl` in packages/shared so the API and web agree on names. `creatorRole: "admin"`, `allowUserToCreateOrganization: false`: organisations are created only by our sign-up route. Domain permissions (assign, unassign, cancel, create job) are our own checks on the role (1.5), not Better Auth's.
- **Sign-up.** One request creates the user, the organisation and the admin membership. 1.2 makes these writes atomic (the adapter's `transaction` option, or deleting the user if the organisation fails) and tests that a failure leaves no user behind.
- **Sessions.** Database sessions, Better Auth's defaults (7 days, refreshed daily), cookie cache off so sign-out and role changes apply on the next request. No `secondaryStorage`, so Redis holds no sessions (invariant 6). Cookie prefix `relay`. Secure is set hosted because the base URL is https.
- **Per request.** A Hono middleware calls `auth.api.getSession`, then loads the one member row, and sets `{ userId, orgId, role }`. No session: 401. Signed in but the record is in another org: 404. Wrong role: 403. The session's `activeOrganizationId` is not relied on.
- **Origins.** A new `WEB_ORIGIN` variable in apps/api is Better Auth's `baseURL`, its only trusted origin, and the origin `csrf()` accepts. `BETTER_AUTH_SECRET` (at least 32 characters) is a new required variable. .env.example gets a local-only placeholder secret, labelled as such; the hosted one is generated in 3.2.
- **Web.** The signed-in layout asks `GET /api/me`; a 401 sends the browser to `/sign-in` on the client. No `proxy.ts`.
- **Demo.** 1.7's button calls an API route that signs into the seeded demo dispatcher on the server, so no password reaches the web bundle.

## Consequences

- Easier: every byte the API returns is in our schemas and the OpenAPI spec. Tenant isolation is one pattern that every endpoint test copies.
- Easier: `auth.api` calls run in plain bun tests against the Compose Postgres, the same way the probe did, so 1.2 tests need no HTTP mocking.
- Harder: origin checks and rate limiting are ours to keep. 1.2 tests that a foreign Origin gets 403 and that repeated sign-ins get 429. The limiter is per process, which fits the single hosted container; a second instance would need a shared store and an ADR.
- Harder: Better Auth upgrades can change `auth.api` shapes. Pin it exactly, as every other dependency is.
- Watch: about 0.5 s per sign-in at 0.1 CPU (probe step 6), on top of the cold start. Acceptable; revisit if 3.4 measures worse.
- Watch: 3.4 must confirm that Vercel's rewrite carries the cookie and Origin to Render, and which header holds the client IP for the limiter.
- Follow-on: 1.2 puts `/events` behind a session; 1.5 makes `/ping` admin-only; `/health` and `/ready` stay public for host healthchecks. `/events` moves to per-org channels when job changes flow (4.6), with a tenant isolation test.
- Follow-on: 1.6 needs a local mail catcher in Compose and a way to send SMTP from the API. Neither is allowed by ADR 0001 or this ADR, so 1.6 needs its own ADR before it starts. How invitations work on the free hosted demo, with no mail service, is part of that decision.
- Relation to ADR 0001: Better Auth still lives in the API with the Drizzle adapter; only its HTTP handler is not exposed. The owner may treat this as refining 0001 rather than superseding it.
- Back out: Better Auth is used only in apps/api's auth module and the generated tables. Option A can be adopted later by mounting the handler behind a response filter; Option C would replace the module and keep the tables' shape. Adding RLS later (10.7) layers on S1 without changing the repository API.
