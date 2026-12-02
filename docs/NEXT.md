# Next

State: ready
Item: 2.3 Schema: jobs (service, window, location, driver, scheduled stop time, tracking token, proof of delivery) and job events (actor is a user or "system"), with constraints and indexes.
Branch: none
Stacking: off

## Where to resume

1. 2.2 (fleet schema) is approved on step/2.2-fleet-schema, PR #17; the owner merges it. Migration `0003_fleet` adds depot, driver, vehicle and shift.
2. 2.3 goes in its own file in `packages/db/src/schema`, re-exported from `index.ts`, with a drizzle-kit migration after `0003_fleet`. Use the helpers and the SRID 4326 `point` type in `schema/columns.ts` for the job location.
3. Follow 2.2's tenancy pattern: `org_id` on both tables, and composite `(org_id, id)` foreign keys so a job cannot point at another org's driver and an event cannot point at another org's job. `driver` already has a unique `(org_id, id)`; `job` needs one too.
4. Status values come from `@relay/shared/jobs` (statuses, actors, failure reasons), so a check constraint can hold the column to them. A failed job needs a reason. Job events are append-only, and their actor is a user (by id) or "system".
5. Services per PRODUCT.md: Standard (AM or PM window) and Same-day (2 hour window). The tracking token must be unique and unguessable. Proof of delivery is a recipient name and a placeholder signature.
6. Schema changes need integration tests against the Compose Postgres in the same branch (Rule 4). No endpoint is added, so no tenant isolation test yet.
7. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.
