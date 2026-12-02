import { fakeOrgId } from "@relay/db/testing";
import type { Accounts, Principal } from "./auth/accounts.ts";

// Shared by the API tests that are not about auth.

export const WEB_ORIGIN = "http://localhost:3100";

const unused = () => Promise.reject(new Error("not used by this test"));

export const signedOut: Accounts = {
  signUp: unused,
  signIn: unused,
  signOut: unused,
  current: () => Promise.resolve(undefined),
};

export const principal: Principal = {
  userId: "00000000-0000-4000-8000-000000000001",
  orgId: fakeOrgId("00000000-0000-4000-8000-000000000002"),
  role: "dispatcher",
  user: { name: "Test Dispatcher", email: "dispatcher@example.test" },
  organisation: { name: "Test Couriers" },
};

export const signedIn: Accounts = { ...signedOut, current: () => Promise.resolve(principal) };

export const adminPrincipal: Principal = {
  ...principal,
  role: "admin",
  user: { name: "Test Admin", email: "admin@example.test" },
};

export const signedInAdmin: Accounts = {
  ...signedOut,
  current: () => Promise.resolve(adminPrincipal),
};
