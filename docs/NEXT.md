# Next

State: ready
Item: 0.10 Realtime
Branch: none
Stacking: off

## Where to resume

1. Commit 0.9 on step/0.9-worker-queue and merge it into master, then run /next.
2. 0.10 cuts step/0.10-realtime from master. ADR 0001 chose Server-Sent Events from the API through the Next rewrite, fanned out from Redis pub/sub.
3. One channel with a heartbeat every few seconds, shown arriving on the status page (apps/web/app/(app)/status/page.tsx).
4. Redis stays queue and pub/sub only (invariant 6). The web app reaches the API only through the `/api` rewrite on port 3100.
