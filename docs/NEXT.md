# Next

State: ready
Item: 0.5 Local infrastructure
Branch: none
Stacking: off

## Notes

0.4 is done (approved by the owner). Merge step/0.4-env-loader into master before cutting step/0.5 from master. 0.5 uses the postgis/postgis and redis Docker images, which ADR 0001 allows; the Compose defaults must match DATABASE_URL and REDIS_URL in .env.example. apps/web has no env.ts yet: 0.8 adds one with the API URL for the rewrite. The repo has no remote, so open no PR. Claude does not commit; the owner commits.
