# Status

Facts only. /audit rewrites this file; /step adds to Done after the owner approves.

## Done

- 0.2 Review ADR 0001, install Docker, check Bun, create the repo.

## Works

Nothing yet.

## Broken

Nothing yet.

## Not tested

Nothing yet.

## Missing

Everything in docs/ROADMAP.md from 0.3 on.

## Findings

- ADR 0001 is Accepted. Bun is 1.4.5, the pinned version. Docker 29.8.1, Compose 5.7.1 and Buildx 0.39.0 work.
- The repo is local only, with no GitHub remote. The owner is not publishing it yet. Pushing and PRs are skipped until there is a remote, and 0.13 (CI on GitHub Actions) needs one.
- The default branch is master, not main. The owner chose this. Step branches are cut from master.

## Needs your run

Nothing yet.
