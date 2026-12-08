# Architecture decision records

One file per decision: docs/adr/NNNN-short-slug.md, numbered from 0001.

## Rules

- Claude drafts every ADR with Status: Proposed. Only the owner sets Accepted, Rejected or Superseded.
- An ADR is short: enough for someone new to understand what was decided and why.
- Context holds facts, with sources. Anything that could not be verified says so.
- Two to four real options, each with its costs. Free hosting is a hard constraint, so cost and card requirements are always stated.
- A new ADR that contradicts an Accepted one names it as superseded. The owner updates the old one's status.

## Template

```
# NNNN: Title

Status: Proposed
Date: YYYY-MM-DD
Roadmap: <item number>
Supersedes: none

## Context

What forces this decision. Facts and constraints, with links.

## Options

### Option A: name
What it is. Pros. Cons. Cost on free tiers.

### Option B: name
...

## Decision

Recommendation: which option, and why, in a few lines.

## Consequences

What becomes easier, what becomes harder, what to watch, and how to back out.
```

## Index

- [0001: Stack, repo layout and hosting](0001-stack-layout-and-hosting.md): Accepted. Roadmap 0.1.
- [0002: Web UI dependencies for shadcn/ui and Tailwind v4](0002-web-ui-dependencies.md): Accepted. Roadmap 0.8.
- [0003: Auth and tenancy](0003-auth-and-tenancy.md): Accepted. Roadmap 1.1.
- [0004: Deployment](0004-deployment.md): Accepted. Roadmap 3.1. Supersedes 0001 in part (Redis host).
- [0005: Simulation design](0005-simulation-design.md): Accepted. Roadmap 4.1.
