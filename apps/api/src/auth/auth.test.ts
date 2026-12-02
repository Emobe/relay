import { describe, expect, test } from "bun:test";
import { account, member, organization, session, user } from "@relay/db/schema";
import { testDb, type Tx, withRollback } from "@relay/db/testing";
import { MEMBER_ROLE } from "@relay/shared/auth";
import {
  ana,
  appFor,
  appOn,
  ben,
  type Person,
  send,
  sessionCookie,
  signUp,
  TEST_SECRET,
  testDemo,
} from "../tenancy-testing.ts";
import { WEB_ORIGIN } from "../testing.ts";
import { createAccounts } from "./accounts.ts";
import { createAuth } from "./auth.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait). Each
// test runs Better Auth on a transaction that is rolled back afterwards.

// The local database may already hold the owner's own sign-ups, so tests look
// only at the rows written after existingIds was taken. Ids are uuids, so one
// set covers every table.
async function existingIds(tx: Tx): Promise<Set<string>> {
  const tables = await Promise.all([
    tx.select({ id: user.id }).from(user),
    tx.select({ id: organization.id }).from(organization),
    tx.select({ id: member.id }).from(member),
    tx.select({ id: session.id }).from(session),
  ]);
  return new Set(tables.flat().map((row) => row.id));
}

const added = <T extends { id: string }>(rows: T[], before: Set<string>) =>
  rows.filter((row) => !before.has(row.id));

const meOf = (who: Person) => ({
  user: { name: who.name, email: who.email },
  organisation: { name: who.organisationName },
});

describe("POST /auth/sign-up", () => {
  test("creates the user, their organisation and their dispatcher membership, and signs in", async () => {
    await withRollback(async (tx) => {
      const before = await existingIds(tx);
      const app = appOn(tx);
      const res = await send(app, "POST", "/auth/sign-up", { body: ana, origin: WEB_ORIGIN });
      expect(res.status).toBe(201);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(meOf(ana));

      const [created] = added(await tx.select().from(user), before);
      const memberships = added(await tx.select().from(member), before);
      const orgs = added(await tx.select().from(organization), before);
      expect(created).toBeDefined();
      expect(memberships).toHaveLength(1);
      expect(memberships[0]?.userId).toBe(created?.id ?? "");
      expect(memberships[0]?.role).toBe(MEMBER_ROLE);
      expect(orgs.map((org) => org.name)).toEqual([ana.organisationName]);
      expect(memberships[0]?.organizationId).toBe(orgs[0]?.id ?? "");

      // Nothing internal in the body: no ids, no session token (invariant 8).
      const [row] = added(await tx.select().from(session), before);
      for (const hidden of [created?.id, orgs[0]?.id, row?.token]) {
        expect(text).not.toContain(String(hidden));
      }

      const cookie = res.headers.getSetCookie().find((c) => c.startsWith("relay.session_token="));
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Lax");
    });
  });

  test("is 409 when the email is taken, and adds nothing", async () => {
    await withRollback(async (tx) => {
      const before = await existingIds(tx);
      const app = appOn(tx);
      await signUp(app);
      const res = await send(app, "POST", "/auth/sign-up", {
        body: { ...ana, email: "ANA@example.test", organisationName: "Second Org" },
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ status: "email_taken" });
      expect(added(await tx.select().from(user), before)).toHaveLength(1);
      expect(added(await tx.select().from(organization), before)).toHaveLength(1);
    });
  });

  test("is 400 naming the invalid fields, without echoing them", async () => {
    await withRollback(async (tx) => {
      const before = await existingIds(tx);
      const res = await send(appOn(tx), "POST", "/auth/sign-up", {
        body: { ...ana, email: "not-an-email", password: "short" },
      });
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        status: "invalid_request",
        fields: ["email", "password"],
      });
      expect(text).not.toContain("short");
      expect(added(await tx.select().from(user), before)).toEqual([]);
    });
  });
});

describe("POST /auth/sign-in", () => {
  test("signs in with the right password", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      await signUp(app);
      const res = await send(app, "POST", "/auth/sign-in", {
        body: { email: ana.email, password: ana.password },
        origin: WEB_ORIGIN,
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(meOf(ana));
      expect(text).not.toContain("token");

      const me = await send(app, "GET", "/me", { cookie: sessionCookie(res) });
      expect(await me.json()).toEqual(meOf(ana));
    });
  });

  test("is 401 for a wrong password or an unknown email, the same either way", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      await signUp(app);
      for (const body of [
        { email: ana.email, password: "wrong password" },
        { email: "nobody@example.test", password: ana.password },
      ]) {
        const res = await send(app, "POST", "/auth/sign-in", { body });
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ status: "invalid_credentials" });
        expect(res.headers.getSetCookie()).toEqual([]);
      }
    });
  });
});

describe("GET /me", () => {
  test("is 401 without a session cookie or with a made-up one", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      for (const options of [{}, { cookie: "relay.session_token=made-up.value" }]) {
        const res = await send(app, "GET", "/me", options);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ status: "unauthenticated" });
      }
    });
  });

  test("each user sees only their own organisation", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const anaCookie = await signUp(app, ana);
      const benCookie = await signUp(app, ben);
      expect(await (await send(app, "GET", "/me", { cookie: anaCookie })).json()).toEqual(
        meOf(ana),
      );
      expect(await (await send(app, "GET", "/me", { cookie: benCookie })).json()).toEqual(
        meOf(ben),
      );
    });
  });
});

describe("POST /auth/sign-out", () => {
  test("ends the session, clears the cookie, and the old cookie stops working", async () => {
    await withRollback(async (tx) => {
      const before = await existingIds(tx);
      const app = appOn(tx);
      const cookie = await signUp(app);
      const res = await send(app, "POST", "/auth/sign-out", { cookie, origin: WEB_ORIGIN });
      expect(res.status).toBe(204);
      const cleared = res.headers.getSetCookie().find((c) => c.startsWith("relay.session_token="));
      expect(cleared).toContain("Max-Age=0");
      expect(added(await tx.select().from(session), before)).toEqual([]);
      expect((await send(app, "GET", "/me", { cookie })).status).toBe(401);
    });
  });

  test("is 204 without a session", async () => {
    await withRollback(async (tx) => {
      const res = await send(appOn(tx), "POST", "/auth/sign-out");
      expect(res.status).toBe(204);
    });
  });
});

describe("rate limits", () => {
  test("the 6th sign-in for one email within a minute is 429, even from other addresses", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      await signUp(app);
      const attempt = (n: number) =>
        send(app, "POST", "/auth/sign-in", {
          body: { email: ana.email, password: "wrong password" },
          ip: `192.0.2.${String(n)}`,
        });
      for (let n = 1; n <= 5; n++) expect((await attempt(n)).status).toBe(401);
      const res = await attempt(6);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ status: "rate_limited" });
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);

      // Even the right password waits until the window resets.
      const right = await send(app, "POST", "/auth/sign-in", {
        body: { email: ana.email, password: ana.password },
      });
      expect(right.status).toBe(429);
    });
  });

  test("the 21st sign-in from one address within a minute is 429", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const attempt = (n: number) =>
        send(app, "POST", "/auth/sign-in", {
          body: { email: `user${String(n)}@example.test`, password: "wrong password" },
          ip: "198.51.100.7",
        });
      for (let n = 1; n <= 20; n++) expect((await attempt(n)).status).toBe(401);
      expect((await attempt(21)).status).toBe(429);
    });
  });

  test("the 6th sign-up from one address within an hour is 429", async () => {
    await withRollback(async (tx) => {
      const before = await existingIds(tx);
      const app = appOn(tx);
      const attempt = (n: number) =>
        send(app, "POST", "/auth/sign-up", {
          body: { ...ana, email: `user${String(n)}@example.test` },
          ip: "203.0.113.9",
        });
      for (let n = 1; n <= 5; n++) expect((await attempt(n)).status).toBe(201);
      expect((await attempt(6)).status).toBe(429);
      expect(added(await tx.select().from(user), before)).toHaveLength(5);
    });
  });
});

describe("origin check", () => {
  test("refuses sign-in from a page on another origin, JSON or form", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      await signUp(app);
      const json = await send(app, "POST", "/auth/sign-in", {
        body: { email: ana.email, password: ana.password },
        origin: "https://evil.example",
      });
      expect(json.status).toBe(403);
      expect(await json.json()).toEqual({ status: "forbidden_origin" });
      expect(json.headers.getSetCookie()).toEqual([]);

      const form = await app.request("/auth/sign-in", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ email: ana.email, password: ana.password }),
      });
      expect(form.status).toBe(403);
    });
  });
});

// Outside a rolled-back transaction: a failed insert would abort the test's
// transaction, and the undo could not run. A trigger fails the membership
// insert for this run's organisation name only, so the organisation row is
// already written when sign-up fails, and it is dropped again afterwards.
describe("sign-up atomicity against the real pool", () => {
  test("leaves no user, session or organisation behind when the membership fails", async () => {
    const { db } = testDb;
    const run = crypto.randomUUID().replaceAll("-", "");
    const orgName = `Refused ${run}`;
    const email = `refused-${run}@example.test`;
    await db.execute(`
      create function refuse_${run}() returns trigger language plpgsql as $$
      begin
        if exists (select 1 from organization where id = new.org_id and name = '${orgName}') then
          raise exception 'membership refused by test';
        end if;
        return new;
      end $$;
      create trigger refuse_${run} before insert on member
        for each row execute function refuse_${run}();`);
    try {
      const auth = createAuth({ db, webOrigin: WEB_ORIGIN, secret: TEST_SECRET });
      const app = appFor(createAccounts(auth, db, testDemo), db);
      const res = await app.request("/auth/sign-up", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...ana, email, organisationName: orgName }),
      });
      expect(res.status).toBe(500);
      expect(res.headers.getSetCookie()).toEqual([]);

      const users = await db.select().from(user);
      const orgs = await db.select().from(organization);
      expect(users.filter((row) => row.email === email)).toEqual([]);
      expect(orgs.filter((row) => row.name === orgName)).toEqual([]);
      const accounts = await db.select().from(account);
      const sessions = await db.select().from(session);
      const userIds = new Set(users.map((row) => row.id));
      expect(accounts.filter((row) => !userIds.has(row.userId))).toEqual([]);
      expect(sessions.filter((row) => !userIds.has(row.userId))).toEqual([]);
    } finally {
      await db.execute(`drop trigger refuse_${run} on member; drop function refuse_${run}();`);
    }
  });
});
