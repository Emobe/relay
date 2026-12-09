import { fakeOrgId } from "@relay/db/testing";
import type { Accounts, Principal } from "./auth/accounts.ts";
import type { CatchUp } from "./catch-up.ts";

// Shared by the API tests that are not about auth.

export const WEB_ORIGIN = "http://localhost:3100";

export const RELEASE = "test-release";

const unused = () => Promise.reject(new Error("not used by this test"));

export const signedOut: Accounts = {
  signUp: unused,
  signIn: unused,
  signInDemo: unused,
  signOut: unused,
  current: () => Promise.resolve(undefined),
};

export const principal: Principal = {
  userId: "00000000-0000-4000-8000-000000000001",
  orgId: fakeOrgId("00000000-0000-4000-8000-000000000002"),
  user: { name: "Test Dispatcher", email: "dispatcher@example.test" },
  organisation: { name: "Test Couriers" },
};

export const signedIn: Accounts = { ...signedOut, current: () => Promise.resolve(principal) };

// For tests that are not about the simulation.
export const noCatchUp: CatchUp = { run: () => Promise.resolve() };
