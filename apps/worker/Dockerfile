# Worker image. Build from the repo root:
#   docker buildx build --platform linux/amd64 -f apps/worker/Dockerfile .

FROM oven/bun:1.4.5 AS deps
WORKDIR /app
# Every workspace manifest, so the lockfile matches and the filter resolves.
COPY package.json bun.lock bunfig.toml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/sim/package.json packages/sim/
RUN bun install --frozen-lockfile --production --filter @relay/worker

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/apps/worker/node_modules apps/worker/node_modules
COPY --from=deps /app/packages/db/node_modules packages/db/node_modules
COPY --from=deps /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=deps /app/packages/sim/node_modules packages/sim/node_modules
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/shared/src packages/shared/src
# The simulation runner (ADR 0005): data access and the core. Migrations and
# route data stay out; the migrate service and the API use those.
COPY packages/db/package.json packages/db/
COPY packages/db/src packages/db/src
COPY packages/sim/package.json packages/sim/
COPY packages/sim/src packages/sim/src
COPY apps/worker/package.json apps/worker/
COPY apps/worker/src apps/worker/src
USER bun
WORKDIR /app/apps/worker
CMD ["bun", "src/index.ts"]
