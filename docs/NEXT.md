# Next

State: ready
Item: 0.8 Web shell
Branch: none
Stacking: off

## Notes

0.7 is done (approved by the owner). Merge step/0.7-api into master before cutting step/0.8 from master. The API listens on PORT (default 4000) with routes at the root, so the Next rewrite maps `/api/:path*` to `http://localhost:4000/:path*`; the status page reads `/api/ready`. Next.js also reads PORT, so keep the web app off the API's PORT (do not load .env.example into it as-is). Root `bun run dev` runs turbo's persistent dev task. Read apps/web/node_modules/next/dist/docs for Next 16.4.6. ADR 0001 allows next, react, tailwindcss and @tanstack/react-query; check whether shadcn/ui's generated components pull in packages ADR 0001 does not name (for example radix-ui, class-variance-authority, clsx, tailwind-merge, lucide-react) and stop for an ADR if so. Tests need `docker compose up -d --wait`. The repo has no remote, so open no PR. Claude does not commit; the owner commits.
