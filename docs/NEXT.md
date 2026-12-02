# Next

State: ready
Item: 1.6 Invitations: admin invites a dispatcher, email to a local mail catcher in Compose, accept flow.
Branch: none
Stacking: off

## Where to resume

1. 1.1 to 1.5 are done and merged to master (1.4 as PR #11, 1.5 as PR #12).
2. 1.6 needs its own ADR before any code: run /adr 1.6. A local mail catcher in Compose and a way to send SMTP from the API are not covered by ADR 0001 or 0003, and the ADR must also say how invitations work on the free hosted demo, which has no mail service (invariant 1).
3. Already in place for it: Better Auth's organization plugin with `invitation` table, `sendInvitationEmail` hook and roles `admin` and `dispatcher` (apps/api/src/auth/auth.ts); `requireRole("admin")` in apps/api/src/auth/roles.ts for the invite routes, so dispatchers can't manage members (PRODUCT.md); `requireSession` and the org-scoped `@relay/db/members` reads.
4. Invitation endpoints are org-scoped: each one copies the tenant isolation test from apps/api/src/tenancy-testing.ts (invariant 2), and responses carry no org id, user id or invitation token beyond what the accept link needs (invariant 8).
5. `setTestRole` in `@relay/db/testing` makes a dispatcher out of a real sign-up in tests until invitations can.
6. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
