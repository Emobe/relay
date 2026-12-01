# Next

State: ready
Item: 0.13 CI
Branch: none
Stacking: off

## Where to resume

1. 0.11 (map worker fix) and 0.12 are approved. The owner commits step/0.12-docker, which holds the 0.12 docs, the map fix and these docs, and merges it into master.
2. Then /next, then /step 0.13 (CI: Opus, high effort), cut as step/0.13-ci from master.
3. 0.13 runs on GitHub Actions: install, lint, typecheck, test against real Postgres and Redis, and build every Docker image. The GitHub remote exists as origin.
