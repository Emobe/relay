# API image. Build from the repo root:
#   docker buildx build --platform linux/amd64 --build-arg RELEASE=<commit sha> -f apps/api/Dockerfile .
#
# One image for everything hosted (ADR 0004): `bun src/index.ts` runs the API
# alone (Compose), `bun src/hosted.ts` the API and the ping worker in one
# process (Render), and it also runs the migrations and the seed.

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
RUN bun install --frozen-lockfile --production --filter @relay/api

FROM oven/bun:1.4.5-slim
# Links the GHCR package to the repo, so the release workflow's GITHUB_TOKEN
# may push new tags.
LABEL org.opencontainers.image.source=https://github.com/Emobe/relay
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/apps/api/node_modules apps/api/node_modules
COPY --from=deps /app/packages/db/node_modules packages/db/node_modules
COPY --from=deps /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=deps /app/packages/sim/node_modules packages/sim/node_modules
COPY --from=deps /app/apps/worker/node_modules apps/worker/node_modules
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY packages/db/package.json packages/db/
COPY packages/db/src packages/db/src
COPY packages/db/drizzle packages/db/drizzle
# The seed's routes, and later the simulation.
COPY packages/sim/package.json packages/sim/
COPY packages/sim/src packages/sim/src
COPY packages/sim/data packages/sim/data
# The ping worker that hosted.ts runs in the same process.
COPY apps/worker/package.json apps/worker/
COPY apps/worker/src apps/worker/src
COPY apps/api/package.json apps/api/
COPY apps/api/src apps/api/src
# The commit the image was built from, reported on /health. Last, so a new
# commit does not invalidate the layers above.
ARG RELEASE=dev
ENV RELEASE=$RELEASE
USER bun
WORKDIR /app/apps/api
EXPOSE 4000
CMD ["bun", "src/index.ts"]
