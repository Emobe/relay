# Next

State: ready
Item: 3.5 "Waking up the demo server" screen while the API cold starts.
Branch: none
Stacking: off

## Where to resume

1. 3.4 is approved and recorded on its own PR (#26). Merge it first, then check its Release run ends with "Deploy the web app" and Vercel builds master (STATUS.md Not tested).
2. Check Render's Events tab for the `relay-api` service: after the first release reported 5007ee3, Render served 151ffaa again (STATUS.md Not tested). If Render goes back to the service's configured image on restart, the release needs another way to set it, which is a 3.3 fix before 3.5 relies on the hosted API.
3. 3.5 per ADR 0004 (Cold starts): before a signed-in screen, the client calls `/api/health` with a 5 s timeout; while it fails, times out or answers something other than our JSON (Render's loading page), show "Waking up the demo server" and retry every 3 s for up to 2 minutes, then offer a retry. Nothing keeps the API awake.
4. Vercel waits up to 120 s for the first byte from the rewrite target; what Render returns to a proxied request during spin-up is still unmeasured, so 3.5 treats any non-JSON answer as waking.
5. `AuthGate` (`apps/web/components/auth-gate.tsx`) already shows "Cannot reach the API" and retries `/api/me` every 5 s; 3.5 builds on it rather than adding a second check.
6. Hosted URLs: API `https://relay-api-6fqk.onrender.com`, web `https://relay-rose-chi.vercel.app`. Locally, run the Gate in an `oven/bun:1.4.5` container (port 5432 and Windows path findings in STATUS.md).
7. Carried over: ADR 0001's superseded-in-part note is the owner's edit; the other 11 routes are the owner's, before 9.4; optional README line that CI runs the Gate and builds the images on every PR.
