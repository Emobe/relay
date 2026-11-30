# Next

State: ready
Item: 0.6 Database package
Branch: none
Stacking: off

## Notes

0.5 is done (approved by the owner). Merge step/0.5-local-infra into master before cutting step/0.6 from master. 0.6 uses drizzle-orm, drizzle-kit and postgres (postgres.js), which ADR 0001 allows. Integration tests run against the Compose Postgres (`docker compose up -d --wait`) on DATABASE_URL from .env.example. The image already enables PostGIS in the relay database, so the first migration must use CREATE EXTENSION IF NOT EXISTS. The repo has no remote, so open no PR. Claude does not commit; the owner commits.
