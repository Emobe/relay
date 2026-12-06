# Deploy setup (roadmap 3.2)

Owner's checklist for 3.2: create the host accounts without a card and put every secret and setting from ADR 0004 in place. Nothing here goes into git. Keep the secret values in a password manager, not in the repo, a .env file or a chat.

Order matters, because each host needs a URL from another:

1. Neon (database strings)
2. Generate `BETTER_AUTH_SECRET`
3. Vercel project (its URL becomes `WEB_ORIGIN`)
4. First API image on GHCR (Render needs an image to create the service)
5. Render Key Value, then the Render web service
6. Back to Vercel for `API_ORIGIN` and a deploy hook
7. GitHub `production` environment
8. Checks and what to report to `/step 3.2`

At every sign-up, note whether you were asked for a card. If one is asked for, stop and do not enter it: invariant 1 means that host needs a new ADR.

## 1. Neon (Postgres)

Set it up yourself in the console. Do not use the agent prompt or `neonctl init` Neon offers. That route is built to have an agent wire Neon into a project: add Neon's packages or MCP config and write a `.env`. This repo already has its driver (postgres.js through Drizzle) and its migrations, new dependencies need an ADR, and invariant 9 forbids a committed `.env`. You only need two connection strings.

1. Sign up at neon.com (GitHub sign-in is fine). Choose the Free plan.
2. Create a project:
   - Name: `relay`
   - Postgres version: 18 (matches `postgis/postgis:18-3.6` in Compose)
   - Cloud and region: AWS, Europe (Frankfurt), `eu-central-1`
   - Database name: `relay` (or keep `neondb`; the name only appears in the strings)
3. Open the project's Connect dialog and copy two strings:
   - Pooled: connection pooling on, so the host contains `-pooler`. This becomes Render's `DATABASE_URL`.
   - Direct: connection pooling off. This becomes GitHub's `DATABASE_URL_DIRECT`.
   Keep `?sslmode=require&channel_binding=require` on both. postgres.js 4.2 accepts both parameters.
4. Optional check: in Neon's SQL Editor run
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   SELECT postgis_full_version();
   ```
   This is safe because the first migration also uses `IF NOT EXISTS`. Note the PostGIS version for the report.
5. Leave the tables empty. Migrations run from the release workflow (3.3), not by hand.

## 2. Generate BETTER_AUTH_SECRET

One value, used in both Render and GitHub. With Bun (any shell):

```sh
bun -e "console.log(crypto.getRandomValues(new Uint8Array(32)).toHex())"
```

Or in PowerShell 7:

```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
```

That prints 64 characters (the schema needs at least 32). Save it in your password manager. Changing it later breaks the demo button until the next reseed (ADR 0004, Consequences).

## 3. Vercel project (web)

1. Sign up at vercel.com with GitHub and choose Hobby.
2. Add New, Project, import `Emobe/relay`. Allow the Vercel GitHub app access to that repo only.
3. Settings at import:
   - Root Directory: `apps/web`
   - Framework: Next.js (detected)
   - Leave the build and install commands at their defaults. 3.4 sets the Bun build (`bunVersion: "1.4.x"`) and anything else the build needs.
   - No environment variables yet: `API_ORIGIN` needs the Render URL, which does not exist until section 5. Section 6 adds it and redeploys. Do not skip section 6.
4. Deploy. If the first build fails, leave it: 3.4 makes the web deploy work. Right now you only need the project, its URL and a deploy hook.
5. Note the production URL from the project's Domains, for example `https://relay-xxxx.vercel.app`. That is `WEB_ORIGIN`: scheme and host only, no trailing slash or path.
6. Settings, Functions, Function Region: Frankfurt (`fra1`).

## 4. First API image on GHCR

Render's image-backed service needs an existing image when you create it. From 3.3 on, the release workflow pushes images. This one is pushed by hand, once, with Docker Desktop running, from the repo root on master.

PowerShell:

```powershell
gh auth refresh -h github.com -s write:packages
gh auth token | docker login ghcr.io -u Emobe --password-stdin

$sha = git rev-parse HEAD
docker buildx build --platform linux/amd64 --build-arg "RELEASE=$sha" -f apps/api/Dockerfile -t "ghcr.io/emobe/relay-api:$sha" --push .
$sha
```

Git Bash:

```sh
# Give the gh CLI's token permission to push packages, then log Docker in with it
gh auth refresh -h github.com -s write:packages
gh auth token | docker login ghcr.io -u Emobe --password-stdin

# Build for Render's platform, tag with the commit and push
SHA=$(git rev-parse HEAD)
docker buildx build --platform linux/amd64 \
  --build-arg RELEASE=$SHA \
  -f apps/api/Dockerfile \
  -t ghcr.io/emobe/relay-api:$SHA \
  --push .
echo $SHA
```

The image name must be lowercase (`emobe`). Then, on GitHub, open your profile, Packages, `relay-api`, Package settings:

- Change visibility to Public. Render pulls it with no credential, and GHCR is free for public packages.
- Manage Actions access, Add repository, `relay`, role Write. Without this, the release workflow's `GITHUB_TOKEN` cannot push to a package that a personal token created.

## 5. Render (API, worker and Key Value)

Sign up at render.com with GitHub. The workspace stays on the free Hobby plan. Note whether sign-up or any later step asks for a card. ADR 0004 left that unverified.

### 5a. Key Value (Redis)

Create the Key Value first, so the web service can use its URL.

1. The New button at the top of the dashboard, then Key Value, or go straight to `dashboard.render.com/new/redis`. (Environment Groups in the sidebar are shared env var sets, not Key Value.)
2. Name `relay-kv`, Region Frankfurt (EU Central).
3. Maxmemory Policy: `noeviction`. This is chosen at creation and cannot be changed later. Persistence is not offered on free, which is fine (invariant 6).
4. Scroll down to the compute plan and pick Free, then Create Key Value. It is ready when its status says Available.
5. Leave external access off (no IP allow list).
6. When it is live, copy the **Internal** Key Value URL (`redis://red-...:6379`). That is `REDIS_URL`. Note the Valkey version it shows.

### 5b. Web service (API and ping worker)

1. New, Web Service, Existing Image.
2. Image URL: `ghcr.io/emobe/relay-api:<SHA from step 4>`. No credential.
3. Name `relay-api` (the URL becomes `https://relay-api.onrender.com`, or that name with a suffix if it is taken). Region Frankfurt, same as the Key Value. Instance Type Free.
4. Environment variables:

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon **pooled** string |
   | `REDIS_URL` | Key Value internal URL |
   | `WEB_ORIGIN` | Vercel production URL from step 3 |
   | `BETTER_AUTH_SECRET` | the value from step 2 |

   Do not set `PORT` (Render sets it and the API reads it) or `RELEASE` (the image bakes it in).
5. Advanced:
   - Health Check Path: `/ready`
   - Docker Command: `bun src/hosted.ts`. This is required. The image's default runs the API with no worker.
6. Create the service and wait for the deploy to go live. The first deploy has no migrations yet. That is fine, because `/ready` only checks that Postgres and Redis answer.
7. Settings, Deploy Hook: copy the URL. That is `RENDER_DEPLOY_HOOK_URL`. Anyone with it can trigger a deploy, so treat it as a secret.
8. Note the service URL. That is `API_URL` (GitHub) and `API_ORIGIN` (Vercel).

## 6. Back to Vercel

1. Settings, Environment Variables, add `API_ORIGIN` = the Render URL (no trailing slash), for Production and Preview. Next.js reads it at build time for the `/api/*` rewrite.
2. Redeploy, or the variable has no effect: Deployments, the latest production deployment, the ⋯ menu, Redeploy. Until then `/api/*` answers 404 `DNS_HOSTNAME_RESOLVED_PRIVATE`, because the build fell back to `http://localhost:4000`.
3. Settings, Git, Deploy Hooks: create one named `release` for branch `master`. Copy the URL. That is `VERCEL_DEPLOY_HOOK_URL`.
4. Since 3.4, `apps/web/vercel.json` turns automatic Git deployments off (`git.deploymentEnabled: false`), so pushes and pull requests no longer deploy. The release workflow calls this hook once the new API serves. The same file sets the Bun runtime (`bunVersion: "1.4.x"`) and the function region (`fra1`).

## 7. GitHub production environment

Repo Settings, Environments, New environment, `production`. Then add:

| Name | Kind | Value |
| --- | --- | --- |
| `DATABASE_URL_DIRECT` | secret | Neon **direct** string |
| `BETTER_AUTH_SECRET` | secret | same value as Render |
| `RENDER_DEPLOY_HOOK_URL` | secret | from 5b step 7 |
| `VERCEL_DEPLOY_HOOK_URL` | secret | from 6 step 2 |
| `API_URL` | variable | the Render URL |

Or with the CLI, from the repo root (each `secret set` prompts for its value, so it stays out of shell history):

```sh
gh api -X PUT repos/{owner}/{repo}/environments/production
gh secret set DATABASE_URL_DIRECT    --env production
gh secret set BETTER_AUTH_SECRET     --env production
gh secret set RENDER_DEPLOY_HOOK_URL --env production
gh secret set VERCEL_DEPLOY_HOOK_URL --env production
gh variable set API_URL --env production --body "https://relay-api.onrender.com"
gh secret list --env production
gh variable list --env production
```

Do not add repository-level secrets. CI keeps using none, and only the release (3.3) and nightly (3.6) workflows use this environment. The image push in 3.3 uses the workflow's own `GITHUB_TOKEN`, so no package token is stored.

## 8. Checks and the report

```sh
curl -s https://<render-url>/health   # shows "release": the SHA from step 4
curl -s https://<render-url>/ready    # Postgres and Redis ok
```

The first call after 15 idle minutes takes about a minute while Render wakes the service. Note roughly how long it took (3.5 uses it).

Then run `/step 3.2` and report the following, without any secret values:

- Card asked for at Neon, Render, Vercel: yes or no for each
- Regions: Neon, Render web service, Render Key Value, Vercel functions
- Neon Postgres version and PostGIS version
- Render Key Value engine and version (Valkey 8 expected)
- The image tag pushed, and that `/health` and `/ready` answered
- The Vercel and Render URLs (they are public)
- That the five GitHub `production` entries exist
- Whether the first Vercel build passed or failed (fine either way, 3.4 handles it)
