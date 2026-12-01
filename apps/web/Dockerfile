# Web image: the standalone Next.js server on Bun (invariant 7). Build from the repo root:
#   docker buildx build --platform linux/amd64 -f apps/web/Dockerfile .

FROM oven/bun:1.4.5 AS build
WORKDIR /app
# Every workspace manifest, so the lockfile matches.
COPY package.json bun.lock bunfig.toml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/sim/package.json packages/sim/
# A full install: next build needs devDependencies, including TypeScript and
# @types/bun from the root, which a workspace filter leaves out. This stage is
# not shipped; the runtime gets only the traced standalone output.
RUN bun install --frozen-lockfile
COPY packages/config packages/config
# The web app imports @relay/shared (role names), compiled into the bundle.
COPY packages/shared packages/shared
COPY apps/web apps/web
# Rewrites are fixed at build time, so the API's address is baked in here.
ARG API_ORIGIN=http://api:4000
ENV API_ORIGIN=${API_ORIGIN} NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/apps/web
RUN bun run build

FROM oven/bun:1.4.5-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
USER bun
WORKDIR /app/apps/web
EXPOSE 3100
CMD ["bun", "server.js"]
