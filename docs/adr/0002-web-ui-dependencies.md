# 0002: Web UI dependencies for shadcn/ui and Tailwind v4

Status: Accepted
Date: 2026-11-30
Roadmap: 0.8
Supersedes: none

## Context

PRODUCT.md fixes Next.js 16, React, Tailwind, shadcn/ui and TanStack Query for the web app. ADR 0001 lets the web app depend on next, react, tailwindcss, @tanstack/react-query, eslint-config-next, prettier-plugin-tailwindcss, happy-dom and @testing-library/react. It says anything else needs its own ADR. shadcn/ui is not one package: it is a CLI that copies component source into the app, and that source imports other packages. Step 0.8 (web shell with a sidebar) stopped here. apps/web today has only an ESLint config and a tsconfig.

All facts below were checked on 2026-11-30.

### Versions (npm registry, `npm view <pkg> version`)

next 16.4.6, react and react-dom 19.3.1, @types/react 19.3.3, @types/react-dom 19.3.0, tailwindcss 4.3.5, @tailwindcss/turbopack 4.3.5, @tailwindcss/postcss 4.3.5, @tanstack/react-query 5.108.4, shadcn 4.23.1, radix-ui 1.8.1, @base-ui/react 1.9.0, class-variance-authority 0.7.1, cn 0.5.2, lucide-react 1.84.0, tw-animate-css 1.4.0, clsx 2.1.1, tailwind-merge 3.7.1.

Weekly downloads (api.npmjs.org, last week): clsx 161.5M, lucide-react 131.3M, tailwind-merge 106.3M, @base-ui/react 28.7M, radix-ui 26.2M, cn 23.9M. All are MIT, except class-variance-authority (Apache-2.0) and lucide-react (ISC).

### What shadcn now generates

- Base UI has been the default for new projects since July 2026. Radix is still supported with `shadcn init -b radix` ([changelog: Base UI default](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default)). The choice is recorded as the `style` in components.json, so later `shadcn add` calls follow it without a flag.
- Since September 2026, components import `cn` from the `cn` package rather than a local helper built on clsx and tailwind-merge ([changelog: cn](https://ui.shadcn.com/docs/changelog/2026-09-cn), [CLI docs](https://ui.shadcn.com/cli)). The `cn` npm name was created in 2013 for an unrelated package (0.1.x, "Chuck Norris jokes"). Its releases under shadcn (repo shadcn-ui/cn) started at 0.2.0 on 2026-09-01, so the current line is three months old. Its speed claims come from its own README and were not checked.
- Registry items for new-york-v4 (ui.shadcn.com/r/styles/new-york-v4): `index` needs class-variance-authority, cn, lucide-react and radix-ui, plus shadcn and tw-animate-css as devDependencies. `sidebar` needs cn, radix-ui, class-variance-authority and lucide-react, and pulls in button, separator, sheet, tooltip, input, use-mobile and skeleton.

### What was run

In throwaway apps in the session scratchpad (not in this repo), on Bun 1.4.5:

1. `bun create next-app@16.4.6 --ts --tailwind --app --use-bun --eslint --turbopack`. The scaffold wires Tailwind through `@tailwindcss/turbopack` as a Turbopack CSS loader in next.config.ts, with no postcss.config. The Next.js docs bundled with 16.4.6 (`01-app/01-getting-started/11-css.md`) still show `@tailwindcss/postcss` with a postcss.config.mjs. Only the Turbopack path was built here.
2. Two copies, `shadcn@4.23.1 init -d` (style base-nova) and `init -d -b radix` (style radix-nova), then `shadcn add sidebar` in each. Packages added:
   - base-nova: @base-ui/react, class-variance-authority, cn, lucide-react, shadcn, tw-animate-css.
   - radix-nova: the same with radix-ui in place of @base-ui/react.
   - Both put shadcn and tw-animate-css in `dependencies`. globals.css imports `tailwindcss`, `tw-animate-css` and `shadcn/tailwind.css`. Every generated component imports `cn` from "cn" directly; lib/utils.ts only re-exports it.
3. A page using SidebarProvider, Sidebar, SidebarMenuButton, a lucide icon and TooltipProvider, with `output: "standalone"`. `bun --bun next build` passed for both on TypeScript 6.0.3. `bun .next/standalone/server.js` served the sidebar for both. Total client chunks: base 728 KB, radix 688 KB (uncompressed, whole app).
4. The generated code checked against this repo's strictness (tsconfig.base.json options plus DOM and JSX, ESLint strictTypeChecked and stylisticTypeChecked). tsc: 0 errors for both. ESLint: 9 errors for both, all in sidebar.tsx and use-mobile.ts (restrict-template-expressions 4, no-confusing-void-expression 4, consistent-type-definitions 1). 5 of them are auto-fixable.
5. `@types/bun` 1.4.5 depends on bun-types, which depends on `@types/node`, so the repo's existing types already cover Node types that Next needs.

Not verified: moving shadcn and tw-animate-css to devDependencies (CSS is compiled at build, so standalone output should not need them at runtime), and the `@tailwindcss/postcss` path.

### Other packages Next needs that ADR 0001 does not name

react-dom, @types/react and @types/react-dom. Tailwind v4 needs one integration package, either @tailwindcss/turbopack or @tailwindcss/postcss (which also brings postcss).

## Options

### Option A: shadcn defaults, Base UI (style base-nova)
Runtime: @base-ui/react, class-variance-authority, cn, lucide-react. Build: shadcn, tw-animate-css.
Pros: matches the current shadcn docs and the default CLI, so examples work as written. Base UI is maintained by the MUI team ([mui/base-ui](https://github.com/mui/base-ui)) and is where shadcn is heading. Cons: Base UI as the shadcn default is four months old, so fewer existing shadcn codebases use it. A slightly larger bundle in the probe (40 KB). Cost: free, no services.

### Option B: shadcn with Radix (style radix-nova)
The same as A with radix-ui in place of @base-ui/react. `init -b radix` once; components.json keeps it.
Pros: Radix was shadcn's only primitive layer until July 2026, so most shadcn code written before then, and therefore most of what a reviewer or employer already knows, is Radix. One package (`radix-ui`). The probe built and served the same as A, with a slightly smaller bundle. Fully supported upstream. Cons: no longer the default, so docs examples default to Base UI and the `-b radix` choice must not be lost. Cost: free.

### Option C: Option B with clsx and tailwind-merge instead of cn
Pros: clsx and tailwind-merge are years old and very widely used, and avoid a package name that changed hands three months ago. Cons: every generated component imports from "cn", so each `shadcn add` means rewriting imports by hand or with a script, and the shadcn CLI (`migrate cn`) only goes the other way. This works against the CLI on every component. Cost: free.

### Option D: copy components by hand, no CLI, no icon package
Paste component source, use inline SVG icons, and pick one primitive package. Pros: the fewest packages. Cons: no `shadcn add` or updates, extra work in every screen step, and it drifts from the shadcn/ui that PRODUCT.md fixes. Cost: free.

## Decision

Recommendation: Option B, with Tailwind through `@tailwindcss/turbopack`.

Radix and Base UI are close here. Both built, served on Bun and passed strict tsc. Job relevance tipped the choice: Radix is what most existing shadcn codebases use, and the swap to Base UI later is supported upstream. Keep `cn` as generated (not Option C), because fighting the CLI on every component costs more than trusting a shadcn-owned package. Use `@tailwindcss/turbopack` because it is what create-next-app 16.4.6 generates and the only path built here.

Dependencies this ADR allows in apps/web:
- Runtime: react-dom, radix-ui, class-variance-authority, cn, lucide-react.
- Build and dev: shadcn (CLI and `shadcn/tailwind.css`), tw-animate-css, @tailwindcss/turbopack, @types/react, @types/react-dom.

Pin exact versions (as listed in Context) in 0.8. Put shadcn and tw-animate-css in devDependencies if the build still passes, otherwise in dependencies.

## Consequences

- Easier: `shadcn add <component>` works in every screen step with no new ADR, as long as it only pulls packages named here. A component that needs a new package (for example a chart or date picker library) needs its own ADR.
- Harder: generated components fail the repo's strict ESLint in a few places (9 errors for the sidebar). 0.8 decides whether to fix them by hand or relax the rules for `components/ui`. Hand fixes get overwritten if a component is re-added with `--overwrite`.
- Watch: `cn` is young under its current owner. Pin it exactly and read its changelog before upgrades.
- Watch: create-next-app 16.4.6 also sets `cacheComponents` and `partialPrefetching` and loads Geist through `next/font/google`, which downloads fonts at build time. That means CI and Docker builds need network access to Google Fonts. These are not part of this decision; 0.8 decides whether to keep them.
- Watch: the Turbopack loader and the postcss plugin are two ways to wire Tailwind. If Turbopack's loader breaks under Bun, switch to `@tailwindcss/postcss` with a new ADR.
- Gate and layout: no Gate change. 0.8 adds apps/web/components.json, components/ui, hooks and lib, and gives the web app its first build script.
- Back out: to move to Base UI, re-init with `-b base` and re-add components. To drop `cn`, a codemod changes each import to a local helper built on clsx and tailwind-merge. Either one needs an ADR that supersedes this one.
