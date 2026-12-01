# Next

State: ready
Item: 1.4 Org-scoped data access helper and the tenant isolation test pattern every later endpoint copies.
Branch: none
Stacking: off

## Where to resume

1. 1.1, 1.2 and 1.3 are done. 1.3 (web sign-up, sign-in, signed-in layout, sign-out) was approved on branch step/1.3-auth-pages; the owner commits and merges it. Cut 1.4 from master after that merge.
2. 1.4 is tenancy, built per ADR 0003 Option S1: org-scoped data access in packages/db takes `orgId` as a required argument and adds it to every query; route handlers never read an org id from the request; a record in another org is not found, so the route answers 404. RLS stays as 10.7 (deferred).
3. Already in place: `requireSession` in apps/api/src/auth/session.ts sets `principal` (`userId`, `orgId`, `role`, user and organisation names) on the request context. `packages/db/src/members.ts` reads memberships. No business tables exist yet; the domain tables come in 2.2, so 1.4 needs one small, real org-scoped record and endpoint to prove the helper and the isolation test (ROADMAP rule 7), with integration tests against the Compose Postgres.
4. Every org-scoped endpoint from here on copies the tenant isolation test: a user in org B gets a 404 for org A's record (invariant 2). Responses never carry org_id (invariant 8).
5. 1.5 (role checks) follows; it also makes `/ping` admin-only. 1.6 (Invitations) still needs its own ADR first: a local mail catcher in Compose and an SMTP client are not covered by ADR 0001 or 0003.
6. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
