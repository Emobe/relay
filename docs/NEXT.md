# Next

State: ready
Item: 1.1 Auth and tenancy (ADR first)
Branch: none
Stacking: off

## Where to resume

1. ADR 0003 (Auth and tenancy) is drafted with Status: Proposed. The owner reviews it and sets it to Accepted or Rejected, then runs /next.
2. Once 0003 is Accepted, 1.1 is done and the next item is 1.2 (Auth in the API), built per ADR 0003: Better Auth as a library behind the API's own routes, Hono's csrf() middleware, an in-memory sign-in limiter, the auth tables in packages/db, and new `WEB_ORIGIN` and `BETTER_AUTH_SECRET` variables for apps/api.
3. 1.6 (Invitations) needs its own ADR first: a local mail catcher in Compose and an SMTP client are not covered by ADR 0001 or 0003.
4. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
