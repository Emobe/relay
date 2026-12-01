# Next

State: ready
Item: 1.1 Auth and tenancy (ADR first)
Branch: none
Stacking: off

## Where to resume

1. 0.13 (CI) is approved. The owner commits the merge of origin/master into step/0.13-ci, pushes it and merges the PR into master, then runs /next.
2. Phase 0 is then complete: 0.1 to 0.14 are all in the Done list of docs/STATUS.md.
3. Optional: add a README line under Checks saying CI runs the Gate and the image builds on every PR. It was left out of 0.13 to avoid a conflict with 0.14's README rewrite.
4. Phase 1 starts with /adr 1.1 (Opus, high effort): sessions between web and API through the first-party rewrite, storing organisations and roles, and enforcing org scoping. ADR 0001 already allows better-auth.
5. The findings in docs/STATUS.md hold notes for Phase 1: the ping routes and `GET /events` need auth, and `/events` moves to per-org channels.
