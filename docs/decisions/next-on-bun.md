# Next.js on Bun, and how to switch to Node

Roadmap: 0.14
Decided in: [ADR 0001](../adr/0001-stack-layout-and-hosting.md) (Accepted)

This note does not make a new decision. It records where the project depends on Bun, how to tell when Bun is the problem, and what moving part of it to Node would involve. Invariant 7 in CLAUDE.md still holds: switching any part to Node needs its own ADR first.

## Why Bun, knowing the risk

PRODUCT.md fixes Bun as the runtime everywhere, including Next.js in production, and accepts that Next.js does not officially support Bun. The Next.js 16.4.6 docs bundled in `apps/web/node_modules/next/dist/docs` describe deploying as a Node.js server, Docker container, static export or platform adapter, and do not mention Bun. `next` declares `engines.node >=20.9.0` and nothing for Bun.

## Where Next.js runs on Bun

- Dev: `bun --bun next dev --port 3100` (apps/web `dev` script). `--bun` makes the `next` CLI run on Bun instead of the Node its shebang names.
- Build: `bun --bun next build`, with `output: "standalone"` in `apps/web/next.config.ts`, then `.next/static` copied into the standalone folder.
- Production locally: `bun .next/standalone/apps/web/server.js` (apps/web `start` script).
- Docker: `apps/web/Dockerfile` builds on `oven/bun:1.4.5` and runs `bun server.js` on `oven/bun:1.4.5-slim`. The Compose healthcheck uses `bun -e` because the slim image has no curl.
- Hosted (from 3.4): Vercel Hobby with `bunVersion: "1.4.x"`, which Vercel calls beta.

## What has been tested

- ADR 0001, in a throwaway app: `next build`, `next start`, the standalone `server.js` and a two-stage Docker image, all on Bun 1.4.2 and 1.4.5. Next warns that `next start` is not meant for standalone output, which is why production runs `server.js`.
- 0.8: the standalone server on Bun serves the shell, and the `/api/*` rewrite reaches the API.
- 0.10: Server-Sent Events pass through the rewrite one at a time under `next dev` and the standalone server.
- 0.11: the maplibre CSS survives the Turbopack Tailwind loader under `next dev` and the standalone server.
- 0.12: the web image runs in the Compose `app` profile and the status page is all green.

Not tested yet: WebSocket upgrades through the rewrite (not needed, realtime is SSE) and Next.js on Vercel's Bun runtime (3.4).

## Signs that Bun broke Next.js

- `next build` fails or hangs on Bun, often right after upgrading Bun or Next.
- `server.js` crashes on start or on the first request, or a page renders on `next dev` but not on the standalone server.
- The `/api` rewrite drops requests, buffers the event stream, or loses cookies.
- The Vercel deployment fails at build or runtime with a Bun runtime error.

Bun and Next.js releases have broken each other before (ADR 0001 cites [simstudioai/sim#6236](https://github.com/simstudioai/sim/pull/6236)). That is why both are pinned exactly: Bun 1.4.5 in `packageManager`, `engines` and the image tags, and `next` 16.4.6.

## Telling Bun apart from Next.js

Run the same build output on Node. If it works there, Bun is the cause.

```
bun run build                                   # from the repo root
cd apps/web/.next/standalone/apps/web
PORT=3100 HOSTNAME=localhost node server.js     # needs Node 20.9 or later
```

Checked in 0.14: the standalone build from `bun run build` served `/status` with a 200 on Node 25.3.0.

If the build itself fails, try `bunx next build` (without `--bun`, so the CLI runs on Node while Bun still installs packages). If that passes and `bun --bun next build` fails, the build is the Bun problem.

Before switching anything, check the Bun and Next.js issue trackers and try the previous patch of each. Pinning back one version is cheaper than changing runtime.

## Switching to Node

Write the ADR first (invariant 7). It names which parts move, the Node version, and any new dependency. Then switch as little as possible, in this order. Bun stays the package manager and test runner in every case; only the runtime of the affected app changes.

### 1. Web only (the likely case)

No code changes. Next.js on Node is the supported path.

- `apps/web/package.json`: `dev` becomes `next dev --port 3100` and `build` becomes `next build && cp ...` (drop `bun --bun` so the `next` CLI runs on Node); `start` becomes `node .next/standalone/apps/web/server.js`.
- `apps/web/Dockerfile`: keep the Bun build stage for `bun install`, or run the build on Node too if the build was what broke. Change the runtime stage to a `node:<lts>-slim` image, `USER node`, `CMD ["node", "server.js"]`.
- `compose.yaml`: the web healthcheck becomes `node -e "fetch('http://localhost:3100/status').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"`.
- Vercel: remove `bunVersion` from `vercel.json` so the default Node runtime builds and serves it.
- `next.config.ts`, the rewrite and the pages do not change.

### 2. API, only if Bun breaks it

The API is Hono, which runs on Node unchanged, but its entry point uses Bun APIs:

- `apps/api/src/index.ts`: `Bun.serve({ port, fetch: app.fetch })` becomes `serve()` from `@hono/node-server`. That package is not in ADR 0001's allowed dependencies, so the ADR must add it. Shutdown needs the Node server's `close()` plus closing open event streams, which `server.stop(true)` does today.
- `apps/api/src/index.ts` and `apps/api/src/checks.ts`: the readiness ping uses Bun's built-in `RedisClient`. Swap it for an ioredis client, which the API already depends on for BullMQ and pub/sub. `checks.ts` also uses Bun's global `Timer` type; use `ReturnType<typeof setTimeout>`.
- `apps/api/src/events.ts`: the 5 second keep-alive exists because `Bun.serve` closes idle connections after 10 seconds. Check Node's timeouts and keep the keep-alive either way.
- Running TypeScript: Bun runs `src/index.ts` directly. Node 22.18 and later strip types natively, but only from erasable syntax; check that the code and its `.ts` import extensions work, or add a build step. Unverified until the ADR tests it.
- Scripts and Dockerfile: `--env-file` and `--watch` exist on Node 22 as well. The runtime image becomes `node:<lts>-slim`, and the Compose healthcheck and the `migrate` command change from `bun` to `node`.

### 3. Worker, only if Bun breaks it

The worker uses no Bun-only APIs: BullMQ and ioredis run on Node. Only its scripts, its Dockerfile runtime stage and the way TypeScript is run change, as for the API.

### Tests

Tests stay on `bun test`. Twelve test files import `bun:test` and `packages/db/src/testing/setup.ts` uses its `afterAll`, so moving tests off Bun would be a separate, larger change and is not part of a runtime fallback.

## Backing out

Each step is reversible by restoring the scripts and Dockerfile from git. Keep the Bun versions pinned while on Node, so moving back is a revert once the upstream fix ships.
