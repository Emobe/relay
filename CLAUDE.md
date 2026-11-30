# Relay

Delivery operations platform for a fictional Leeds courier, Northline Couriers. A simulation, not live tracking: jobs progress on their own with the clock, and dispatchers watch, bring in new orders and assign them. A portfolio project: all data is fake, every layer behind it is real code. Product scope is in docs/PRODUCT.md and must not be contradicted.

## Workflow

Work happens through four commands in .claude/commands:
- /next: tells the owner what to run next. Writes nothing.
- /step <number>: plans, then builds one docs/ROADMAP.md item on its own branch. Never merges.
- /adr <number>: drafts a decision record. Never sets it to Accepted.
- /audit: read-only check of the repo against the docs. Rewrites docs/STATUS.md and docs/NEXT.md only.

Done means the owner tested it and said "I approve". Branches are step/<number>-<short-name>, cut from master.

## Gate

Run from the repo root on Bun 1.4.5. Every step must pass before a commit.

1. Install: `bun install --frozen-lockfile`
2. Everything below in order: `bun run check`
   - Format: `bun run format:check` (Prettier; `bun run format` fixes it. CLAUDE.md and docs/ are not formatted.)
   - Lint: `bun run lint` (ESLint with typescript-eslint strict type-checked, via Turborepo)
   - Typecheck: `bun run typecheck` (tsc --noEmit per workspace)
   - Test: `bun run test` (bun test, in workspaces that have tests). Needs `docker compose up -d --wait` first: packages/db tests run against the Compose Postgres. Never cached by Turborepo.
   - Build: `bun run build` (no workspace builds anything until 0.8)

TypeScript is pinned to 6.0.x because typescript-eslint 8.74 supports only TypeScript below 6.1.

## Invariants

These hold for every item. /step says how each affected one stays true; /audit checks them.
1. Free. No paid service, no card on file, no trial that converts. Any new hosted service needs an Accepted ADR that checked its current free terms.
2. Tenancy. Every business record carries org_id, and every query is scoped by it. Each new org-scoped endpoint ships with a test proving another org gets a 404.
3. Next.js renders and routes only. No route handlers, no server actions, no database access in apps/web. The API owns all data and business logic.
4. Job status changes go only through the shared state machine, and write a job event in the same transaction. That includes changes the simulation makes.
5. The simulation is deterministic: outcomes come from the job, a fixed seed and the time, so hosted and local runs agree and running it twice changes nothing. It never assigns jobs.
6. Redis is a queue and pub/sub only, never a source of truth.
7. Bun is the runtime everywhere, including Next.js in production. Switching any part to Node needs an ADR.
8. API responses never include org_id or internal fields. The public tracking endpoint returns only the fields PRODUCT.md lists.
9. No secrets in git: no .env, keys or tokens. .env.example holds safe defaults only.
10. All people, companies and addresses are fake. No AI features.

## Model guide

- /adr: Opus, high effort.
- /step on auth, tenancy, schema and migrations, the simulation, realtime, the queue, Docker, CI or deployment: Opus, high effort.
- /step on routine endpoints, screens, forms and config: Sonnet, medium effort.
- /audit: Sonnet, medium effort.
- /next: Sonnet, low effort.

## Conventions

- TypeScript strict. Small modules. No dead code.
- Conventional commit messages: feat:, fix:, chore:, test:, docs:.
- Do not add a dependency without saying why and naming the ADR that allows it.
- Check current docs for the pinned versions instead of relying on memory. Next.js: read apps/web/node_modules/next/dist/docs when it exists.
- No em dashes in code comments, commit messages or docs.
