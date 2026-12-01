# Next

State: ready
Item: 0.13 CI
Branch: none
Stacking: off

## Where to resume

1. 0.14 is approved. The owner commits step/0.14-decision-notes and merges it into master, then runs /next.
2. 0.12 (Docker) is merged into master but not yet in the Done list of docs/STATUS.md. The owner confirms whether it was approved; /audit or the next /step records it.
3. 0.13 cuts step/0.13-ci from master (CI: Opus, high effort): a GitHub Actions workflow that installs with Bun 1.4.5, runs format, lint, typecheck, tests against Postgres (postgis/postgis:18-3.6) and Redis service containers, and builds every Dockerfile for linux/amd64.
4. The repo now has a GitHub remote, so the workflow can run on PRs to master.
5. Phase 1 starts with 1.1 (ADR first) once 0.13 is done.
