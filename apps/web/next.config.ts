import type { NextConfig } from "next";

// The browser only talks to the web origin. /api/* is proxied to the API so
// auth cookies stay first-party. Rewrites are fixed at build time.
const apiOrigin = process.env["API_ORIGIN"] ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  // next dev would otherwise write an AGENTS.md into the app.
  agentRules: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"] },
    },
  },
  rewrites() {
    return Promise.resolve([{ source: "/api/:path*", destination: `${apiOrigin}/:path*` }]);
  },
};

export default nextConfig;
