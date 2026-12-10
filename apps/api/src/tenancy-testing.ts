import { expect } from "bun:test";
import type { Database } from "@relay/db/client";
import { createApp } from "./app.ts";
import { type Accounts, createAccounts } from "./auth/accounts.ts";
import { createAuth } from "./auth/auth.ts";
import type { DemoAccount } from "./auth/demo.ts";
import type { CatchUp } from "./catch-up.ts";
import type { Check } from "./checks.ts";
import type { Pings } from "./pings.ts";
import type { Realtime } from "./realtime.ts";
import { noCatchUp, RELEASE, WEB_ORIGIN } from "./testing.ts";

// For API tests against the Compose Postgres: an app with real auth on a
// database (usually a rolled-back transaction), real sign-ups, and the tenant
// isolation check every org-scoped endpoint's tests run (invariant 2).

const up: Check = () => Promise.resolve();
const pings: Pings = {
  enqueue: () => Promise.reject(new Error("not used")),
  get: () => Promise.resolve(undefined),
};
const noRealtime: Realtime = { subscribe: () => () => undefined };

export const TEST_SECRET = "test-only-secret-at-least-32-characters";

export function appFor(
  accounts: Accounts,
  db: Database,
  catchUp: CatchUp = noCatchUp,
  realtime: Realtime = noRealtime,
) {
  return createApp({
    checks: { database: up, redis: up },
    pings,
    realtime,
    accounts,
    catchUp,
    db,
    webOrigin: WEB_ORIGIN,
    release: RELEASE,
  });
}

// A demo account of the tests' own, so a demo account already in the local
// database is never touched.
export const testDemo: DemoAccount = {
  name: "Demo Test",
  email: "demo@example.test",
  password: "demo test password",
  organisationName: "Demo Test Couriers",
};

// The app with Better Auth and every route on db.
export function appOn(db: Database, catchUp: CatchUp = noCatchUp, realtime?: Realtime) {
  const auth = createAuth({ db, webOrigin: WEB_ORIGIN, secret: TEST_SECRET });
  return appFor(createAccounts(auth, db, testDemo), db, catchUp, realtime);
}

export type App = ReturnType<typeof appOn>;

export interface Person {
  name: string;
  email: string;
  password: string;
  organisationName: string;
}

export const ana: Person = {
  name: "Ana Test",
  email: "ana@example.test",
  password: "correct horse battery",
  organisationName: "Ana Couriers",
};

export const ben: Person = {
  name: "Ben Test",
  email: "ben@example.test",
  password: "another long password",
  organisationName: "Ben Freight",
};

export interface Send {
  body?: unknown;
  cookie?: string;
  origin?: string;
  ip?: string;
  idempotencyKey?: string | undefined;
}

export function send(
  app: App,
  method: string,
  path: string,
  { body, cookie, origin, ip, idempotencyKey }: Send = {},
) {
  const headers = new Headers();
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie !== undefined) headers.set("cookie", cookie);
  if (origin !== undefined) headers.set("origin", origin);
  if (ip !== undefined) headers.set("x-forwarded-for", ip);
  if (idempotencyKey !== undefined) headers.set("idempotency-key", idempotencyKey);
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// The name=value part of the session cookie, as a browser would send it back.
export function sessionCookie(res: Response): string {
  const found = res.headers.getSetCookie().find((c) => c.startsWith("relay.session_token="));
  if (found === undefined) throw new Error("no session cookie");
  return found.split(";")[0] ?? "";
}

// Signs up through the real route, which makes a new organisation with the
// person in it. Returns their session cookie.
export async function signUp(app: App, who: Person = ana) {
  const res = await send(app, "POST", "/auth/sign-up", { body: who, origin: WEB_ORIGIN });
  expect(res.status).toBe(201);
  return sessionCookie(res);
}

// Two organisations, each with its one user signed in.
export async function twoOrgs(db: Database) {
  const app = appOn(db);
  const alpha = await signUp(app, ana);
  const beta = await signUp(app, ben);
  return { app, alpha, beta };
}

export interface Isolation {
  // A request for a record that belongs to the owner's organisation.
  path: string;
  // The same request for an id that exists nowhere.
  missingPath: string;
  owner: string;
  other: string;
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  ownerStatus?: number;
}

// The tenant isolation check (invariant 2, ADR 0003). The other organisation
// gets a 404 with exactly the body an unknown id gets, so it cannot even tell
// the record exists; the owner then gets ownerStatus. The other organisation
// goes first, so a write it should not make cannot hide behind the owner's.
export async function expectTenantIsolated(app: App, isolation: Isolation) {
  const { path, missingPath, owner, other, method = "GET", ownerStatus = 200 } = isolation;
  const { body, idempotencyKey } = isolation;
  const request = (to: string, cookie: string) =>
    send(app, method, to, { body, cookie, origin: WEB_ORIGIN, idempotencyKey });

  const missing = await request(missingPath, other);
  expect(missing.status).toBe(404);
  const foreign = await request(path, other);
  expect(foreign.status).toBe(404);
  expect(await foreign.text()).toBe(await missing.text());

  const own = await request(path, owner);
  expect(own.status).toBe(ownerStatus);
}
