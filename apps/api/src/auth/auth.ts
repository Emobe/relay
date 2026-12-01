import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { Database } from "@relay/db/client";
import * as schema from "@relay/db/schema";
import type { Role } from "@relay/shared/auth";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc } from "better-auth/plugins/organization/access";

// Better Auth as a library behind our own routes (ADR 0003, Option B). Its HTTP
// handler is never mounted, so nothing it returns reaches a client unless a
// route of ours copies it into one of our schemas.

const ac = createAccessControl(defaultStatements);

// Better Auth's own permissions for each role: an admin may invite and manage
// members, a dispatcher may not. Domain permissions are our checks (1.5).
const roles = {
  admin: ac.newRole(adminAc.statements),
  dispatcher: ac.newRole(memberAc.statements),
} satisfies Record<Role, unknown>;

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
    // Off, so sign-out and role changes apply on the very next request.
    session: { cookieCache: { enabled: false } },
    advanced: { cookiePrefix: "relay", database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "admin",
        // Organisations are created only by our sign-up route.
        allowUserToCreateOrganization: false,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
