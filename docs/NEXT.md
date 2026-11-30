# Next

State: ready
Item: 0.9 Worker and queue
Branch: none
Stacking: off

## Where to resume

1. Commit 0.8 on step/0.8-web-shell and merge it into master, then run /next.
2. 0.9 cuts step/0.9-worker-queue from master. ADR 0001 allows BullMQ and ioredis.
3. The API enqueues one ping job, the worker handles it, and the status page (apps/web/app/(app)/status/page.tsx) shows it completed. Round-trip test against the Compose Redis.
4. Redis stays a queue only (invariant 6). The web app reaches the API only through the `/api` rewrite on port 3100.
