import type { Database } from "@relay/db/client";
import { findMembership, undoSignUp } from "@relay/db/members";
import type { OrgId } from "@relay/db/org-scope";
import { isAPIError } from "better-auth/api";
import type { Auth } from "./auth.ts";
import { createDemoSignIn, type DemoAccount, type DemoResult } from "./demo.ts";

// Who is signed in, as every route sees it. orgId and userId stay on the
// server: responses carry only what `toMe` picks out (invariant 8).
export interface Principal {
  userId: string;
  orgId: OrgId;
  user: { name: string; email: string };
  organisation: { name: string };
}

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
  organisationName: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

// A signed-in principal and the Set-Cookie headers that carry its session.
export interface Signed {
  principal: Principal;
  cookies: string[];
}

export type SignUpResult = ({ ok: true } & Signed) | { ok: false; reason: "email_taken" };
export type SignInResult = ({ ok: true } & Signed) | { ok: false; reason: "invalid_credentials" };

export interface Accounts {
  signUp(input: SignUpInput, headers: Headers): Promise<SignUpResult>;
  signIn(input: SignInInput, headers: Headers): Promise<SignInResult>;
  signInDemo(headers: Headers): Promise<DemoResult>;
  signOut(headers: Headers): Promise<string[]>;
  current(headers: Headers): Promise<Principal | undefined>;
}

function errorCode(error: unknown): string | undefined {
  if (!isAPIError(error)) return undefined;
  const code: unknown = error.body?.code;
  return typeof code === "string" ? code : undefined;
}

export function createAccounts(auth: Auth, db: Database, demo: DemoAccount): Accounts {
  async function principalFor(user: { id: string; name: string; email: string }) {
    const membership = await findMembership(db, user.id);
    if (membership === undefined) return undefined;
    const principal: Principal = {
      userId: user.id,
      orgId: membership.orgId,
      user: { name: user.name, email: user.email },
      organisation: { name: membership.organisationName },
    };
    return principal;
  }

  async function requirePrincipal(user: { id: string; name: string; email: string }) {
    const principal = await principalFor(user);
    if (principal === undefined) throw new Error(`user ${user.id} has no organisation`);
    return principal;
  }

  const credentials = {
    // Creates the user, their organisation and their membership. Better
    // Auth writes the user, the organisation and the membership in separate
    // transactions, so when the organisation or membership fails, what was
    // written is deleted again (ADR 0003).
    async signUp(input, headers) {
      let signedUp;
      try {
        signedUp = await auth.api.signUpEmail({
          body: { name: input.name, email: input.email, password: input.password },
          headers,
          returnHeaders: true,
        });
      } catch (error) {
        if (errorCode(error) === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
          return { ok: false, reason: "email_taken" };
        }
        throw error;
      }
      const { user } = signedUp.response;
      // The slug is required and unique but never shown, so it is random. It
      // also finds the organisation row again if the membership fails.
      const orgSlug = crypto.randomUUID();
      try {
        // No headers: the organisation is created for userId, server side.
        await auth.api.createOrganization({
          body: { name: input.organisationName, slug: orgSlug, userId: user.id },
        });
      } catch (error) {
        await undoSignUp(db, { userId: user.id, orgSlug });
        throw error;
      }
      return {
        ok: true,
        principal: await requirePrincipal(user),
        cookies: signedUp.headers.getSetCookie(),
      };
    },

    async signIn(input, headers) {
      let signedIn;
      try {
        signedIn = await auth.api.signInEmail({
          body: { email: input.email, password: input.password },
          headers,
          returnHeaders: true,
        });
      } catch (error) {
        if (errorCode(error) === "INVALID_EMAIL_OR_PASSWORD") {
          return { ok: false, reason: "invalid_credentials" };
        }
        throw error;
      }
      return {
        ok: true,
        principal: await requirePrincipal(signedIn.response.user),
        cookies: signedIn.headers.getSetCookie(),
      };
    },
  } satisfies Pick<Accounts, "signUp" | "signIn">;

  return {
    ...credentials,
    signInDemo: createDemoSignIn(credentials, demo),

    // Deletes the session in the cookie, if any, and returns the headers that
    // clear it in the browser. Signing out without a session is not an error.
    async signOut(headers) {
      try {
        const signedOut = await auth.api.signOut({ headers, returnHeaders: true });
        return signedOut.headers.getSetCookie();
      } catch (error) {
        if (isAPIError(error)) return [];
        throw error;
      }
    },

    // The principal for the session cookie in these headers, or undefined when
    // there is no valid session or the user belongs to no organisation.
    async current(headers) {
      const session = await auth.api.getSession({ headers });
      if (session === null) return undefined;
      return principalFor(session.user);
    },
  };
}
