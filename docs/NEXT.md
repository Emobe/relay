# Next

State: ready
Item: 2.6 Test factories for every table, with overrides.
Branch: none
Stacking: off

## Where to resume

1. 2.5 is recorded on step/2.5-seed. Commit and merge it before starting 2.6.
2. For 2.6: `packages/db/src/testing/fleet.ts` says 2.6 replaces its helpers with factories. `jobValues` and the event helpers in `packages/db/src/jobs.test.ts` are the other hand-rolled rows to fold in.
3. The other 11 routes are yours to draw at the end, before 9.4, in `packages/sim/data/routes.geojson`. The seed picks them up with no code change.
4. 3.6 (nightly reseed) needs the seed and `packages/sim` in a hosted image; the API image has neither today.
5. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
