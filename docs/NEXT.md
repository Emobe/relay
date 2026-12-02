# Next

State: ready
Item: 2.5 Seed: Northline org, depot, drivers, vans, shifts, about 250 jobs today (most assigned, with scheduled stop times) and 90 days of history, deterministic, past histories built through the state machine.
Branch: none
Stacking: off

## Where to resume

1. 2.4 is recorded with one route, at `packages/sim/data/routes.geojson` (uncommitted on master: commit it with the 2.5 branch or on its own, your call). The other 11 routes are yours to draw at the end, before 9.4. The file is the place to add them.
2. For 2.5: the one route may be shared by all 12 vans, each at a different time offset, until the other routes exist. The route has 39 points, not 10 to 20; the owner left it.
3. For 2.5: windows and shifts are not tied to clock hours, because the demo should look busy whenever someone visits. Seeded tracking tokens must stay random, not derived from the public seed.
4. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
