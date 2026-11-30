---
description: Read-only audit of the repo against its docs. Rewrites docs/STATUS.md and docs/NEXT.md and nothing else.
---
You are already in the project root. Do not cd anywhere.

Read CLAUDE.md, docs/PRODUCT.md, docs/ROADMAP.md, docs/STATUS.md and docs/adr/README.md first.

Do not change any source file. The only files you write are docs/STATUS.md and docs/NEXT.md.

1. Git: if this is not a git repository, say so under Broken and continue with the rest. Otherwise: current branch, uncommitted changes, every branch with its last commit date, and which are merged into master. Name the dead-end branches. Do not delete or merge anything.
2. Build gate: run the Gate commands in CLAUDE.md that exist so far. Report pass or fail and warning counts, not full output. If there is no code yet, say "no code" and move on. If Docker is available, also check that the Compose stack starts healthy; if it isn't, say so and move on.
3. Check every claim in the existing STATUS.md (Done, Works, Missing, Findings) against the code and correct it. If a claim can only be settled by using the app in a browser, move it to "Needs your run" instead of guessing.
4. Invariants: check each invariant in CLAUDE.md against the code as it exists now. For each, say holds, violated, or not yet testable, with file paths. In particular: any query not scoped by org_id, any route handler or server action or database import in apps/web, any job status written outside the state machine, any data kept only in Redis, any Node runtime without an ADR, any tracked secret, and any config for a paid service or plan.
5. Rewrite docs/STATUS.md with these sections: Done (roadmap numbers the owner has approved), Works (only what a command proved), Broken, Not tested, Missing, Findings, Needs your run. Facts only, with file paths.
6. Rewrite docs/NEXT.md with State: ready and Item set to the number and title of the first roadmap item that STATUS.md shows is not done and is not marked (deferred). Keep any existing Stacking setting. Tell me to /clear and run /next.

Then stop and wait for me.
