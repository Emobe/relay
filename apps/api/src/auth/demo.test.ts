import { describe, expect, test } from "bun:test";
import { member, organization, session, user } from "@relay/db/schema";
import { type Tx, withRollback } from "@relay/db/testing";
import { MEMBER_ROLE } from "@relay/shared/auth";
import { type App, appOn, send, sessionCookie, signUp, testDemo } from "../tenancy-testing.ts";
import { principal, WEB_ORIGIN } from "../testing.ts";
import type { SignInResult, SignUpResult } from "./accounts.ts";
import { createDemoSignIn, demoPassword } from "./demo.ts";

const demoMe = {
  user: { name: testDemo.name, email: testDemo.email },
  organisation: { name: testDemo.organisationName },
};

const pressDemo = (app: App, ip = "192.0.2.1") =>
  send(app, "POST", "/auth/demo", { origin: WEB_ORIGIN, ip });

// The demo account's rows. apps/api has no query builder of its own, so the
// rows are filtered here.
async function demoRows(tx: Tx) {
  const users = (await tx.select().from(user)).filter((row) => row.email === testDemo.email);
  const orgs = (await tx.select().from(organization)).filter(
    (row) => row.name === testDemo.organisationName,
  );
  const memberships = (await tx.select().from(member)).filter((row) =>
    users.some((demo) => demo.id === row.userId),
  );
  return { users, orgs, memberships };
}

describe("demoPassword", () => {
  test("is fixed for a secret, differs between secrets, and fits Better Auth's limits", () => {
    const a = demoPassword("a-secret-of-at-least-thirty-two-chars");
    expect(demoPassword("a-secret-of-at-least-thirty-two-chars")).toBe(a);
    expect(demoPassword("another-secret-of-thirty-two-chars!")).not.toBe(a);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a.length).toBeLessThanOrEqual(128);
  });
});

describe("createDemoSignIn", () => {
  const signed: SignInResult = { ok: true, principal, cookies: ["relay.session_token=x"] };
  const refused: SignInResult = { ok: false, reason: "invalid_credentials" };

  test("two first presses at once share one sign-up", async () => {
    let exists = false;
    let signUps = 0;
    const demo = createDemoSignIn(
      {
        signIn: () => Promise.resolve(exists ? signed : refused),
        signUp: async (): Promise<SignUpResult> => {
          signUps += 1;
          await Promise.resolve();
          exists = true;
          return signed;
        },
      },
      testDemo,
    );
    const results = await Promise.all([demo(new Headers()), demo(new Headers())]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(signUps).toBe(1);
  });

  test("signs in after a sign-up that lost to another process", async () => {
    let signIns = 0;
    const demo = createDemoSignIn(
      {
        signIn: () => Promise.resolve(++signIns === 1 ? refused : signed),
        signUp: () => Promise.resolve({ ok: false, reason: "email_taken" }),
      },
      testDemo,
    );
    expect((await demo(new Headers())).ok).toBe(true);
  });
});

// Integration: needs the Compose Postgres (docker compose up -d --wait). Uses
// the tests' own demo account, inside a rolled-back transaction.
describe("POST /auth/demo", () => {
  test("creates the demo account on first use and signs in as its dispatcher", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const res = await pressDemo(app);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(demoMe);

      const { users, orgs, memberships } = await demoRows(tx);
      expect(users).toHaveLength(1);
      expect(orgs).toHaveLength(1);
      expect(memberships).toHaveLength(1);
      expect(memberships[0]?.role).toBe(MEMBER_ROLE);
      expect(memberships[0]?.organizationId).toBe(orgs[0]?.id ?? "");

      // Nothing internal in the body: no ids, no session token (invariant 8).
      const tokens = (await tx.select().from(session)).filter((row) => row.userId === users[0]?.id);
      for (const hidden of [users[0]?.id, orgs[0]?.id, ...tokens.map((row) => row.token)]) {
        expect(text).not.toContain(String(hidden));
      }

      const me = await send(app, "GET", "/me", { cookie: sessionCookie(res) });
      expect(me.status).toBe(200);
      expect(await me.json()).toEqual(demoMe);
    });
  });

  test("signs into the same account again and adds no user or organisation", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      expect((await pressDemo(app)).status).toBe(200);
      const again = await pressDemo(app);
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual(demoMe);

      const { users, orgs, memberships } = await demoRows(tx);
      expect([users.length, orgs.length, memberships.length]).toEqual([1, 1, 1]);
    });
  });

  test("is 503 when the demo email belongs to an account with another password", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      await signUp(app, { ...testDemo, password: "not the demo password" });
      const res = await pressDemo(app);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ status: "demo_unavailable" });
      expect(res.headers.getSetCookie()).toEqual([]);
    });
  });

  test("is 403 from another origin, and creates nothing", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const res = await send(app, "POST", "/auth/demo", { origin: "https://evil.example" });
      expect(res.status).toBe(403);
      expect((await demoRows(tx)).users).toHaveLength(0);
    });
  });

  test("the 11th press from one address within a minute is 429", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      for (let n = 1; n <= 10; n++) expect((await pressDemo(app, "203.0.113.9")).status).toBe(200);
      const res = await pressDemo(app, "203.0.113.9");
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).not.toBeNull();
      expect((await pressDemo(app, "203.0.113.10")).status).toBe(200);
    });
  });
});
