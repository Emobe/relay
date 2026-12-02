# Next

State: ready
Item: 2.2 Schema: depots (PostGIS point), drivers, vehicles, shifts.
Branch: none
Stacking: off

## Where to resume

1. 2.1 (job state machine) is approved on step/2.1-job-state-machine; the owner commits and merges it. It is `@relay/shared/jobs` and nothing imports it yet.
2. 2.2 is the first domain schema. It goes in `packages/db/src/schema` as its own file re-exported from `index.ts`, with a drizzle-kit migration after `0002_one_role`. Every table carries `org_id` (Invariant 2), with uuid ids and timestamptz like the auth tables.
3. Depots hold a PostGIS point (SRID 4326). PRODUCT.md: one depot, 12 vans and 12 drivers per org; drivers are simulated records, not users.
4. Schema changes need integration tests against the Compose Postgres in the same branch (Rule 4). No endpoint is added, so no tenant isolation test yet, but org scoping should be checkable through `inOrg`.
5. Routes for vans come in 2.4 (owner) and the seed in 2.5, so 2.2 adds no route geometry unless 2.5's needs make it obvious.
6. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
