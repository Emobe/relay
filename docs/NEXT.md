# Next

State: ready
Item: 1.7 "Try the demo as a dispatcher" button signing into a seeded demo account.
Branch: none
Stacking: off

## Where to resume

1. 1.1 to 1.6 are done. 1.6 (one role) is approved on step/1.6-one-role; the owner commits and merges it.
2. There is one role: everyone who signs in is a dispatcher. No admin, no invitations, no email. `MEMBER_ROLE` in `@relay/shared/auth` is the value Better Auth stores; nothing reads it.
3. Already in place for 1.7: our own `POST /auth/sign-in` route and `accounts.signIn` (apps/api/src/auth), the per-email and per-IP sign-in limits, the web sign-in page and `signIn` in apps/web/lib/session.ts.
4. The demo account needs to exist before the button can sign into it. The full Northline seed is 2.5, so 1.7 decides how the demo user and organisation get created now (a small seed or a startup step) and how its password stays out of git (invariant 9).
5. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
