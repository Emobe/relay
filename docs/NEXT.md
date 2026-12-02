# Next

State: ready
Item: 3.1 (ADR first) Deployment: re-check each host's current free terms and card rules, the API and worker sharing one container when hosted, secrets, migrations on release, cold start handling, nightly demo reset.
Branch: none
Stacking: off

## Where to resume

1. 2.6 is recorded on step/2.6-test-factories. Merge it before starting 3.1.
2. 3.1 is ADR first: run /adr 3.1. No code until the ADR is Accepted.
3. The ADR's nightly reset has to cover 3.6's need: the seed and `packages/sim` in a hosted image. The API image has neither today.
4. Tests that need rows use the factories in `@relay/db/testing` (`createOrg`, `createShift`, `createJob`, `onVan` and the rest).
5. The other 11 routes are yours to draw at the end, before 9.4, in `packages/sim/data/routes.geojson`. The seed picks them up with no code change.
6. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
