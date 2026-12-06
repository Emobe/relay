# Next

State: ready
Item: 3.1a Hosted image and entry point (ADR 0004)
Branch: none
Stacking: off

## Where to resume

1. ADR 0004 (docs/adr/0004-deployment.md) is Accepted. ADR 0001 still reads plain Accepted; marking it superseded in part (the Redis host) is the owner's edit.
2. The next build item is 3.1a (hosted image and entry point), then 3.2 (you): create the Render, Neon and Vercel accounts without a card, and the secrets ADR 0004 lists.
3. 2.6 is merged to master (PR #20).
4. Tests that need rows use the factories in `@relay/db/testing` (`createOrg`, `createShift`, `createJob`, `onVan` and the rest).
5. The other 11 routes are yours to draw at the end, before 9.4, in `packages/sim/data/routes.geojson`. The seed picks them up with no code change.
6. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
