import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { Database } from "@relay/db/client";
import * as schema from "@relay/db/schema";
import { MEMBER_ROLE } from "@relay/shared/auth";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, memberAc } from "better-auth/plugins/organization/access";

// Better Auth as a library behind our own routes (ADR 0003, Option B). Its HTTP
// handler is never mounted, so nothing it returns reaches a client unless a
// route of ours copies it into one of our schemas.

const ac = createAccessControl(defaultStatements);

// The one role (PRODUCT.md), with Better Auth's plain member permissions. We
// never call its member or invitation endpoints, so nothing checks them.
const roles = { [MEMBER_ROLE]: ac.newRole(memberAc.statements) };

export interface AuthOptions {
  db: Database;
  // The browser's origin. Sets whether cookies are Secure (only over https).
  webOrigin: string;
  secret: string;
}

export function createAuth({ db, webOrigin, secret }: AuthOptions) {
  return betterAuth({
    appName: "Relay",
    baseURL: webOrigin,
    secret,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: { enabled: true },
    // Off, so sign-out applies on the very next request.
    session: { cookieCache: { enabled: false } },
    advanced: { cookiePrefix: "relay", database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: MEMBER_ROLE,
        // Organisations are created only by our sign-up route.
        allowUserToCreateOrganization: false,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
