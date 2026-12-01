import { describe, expect, test } from "bun:test";
import { member, user } from "@relay/db/schema";
import { withRollback } from "@relay/db/testing";
import { ana, type App, ben, expectTenantIsolated, send, twoOrgs } from "./tenancy-testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

interface MemberBody {
  id: string;
  name: string;
  email: string;
  role: string;
  joinedAt: string;
}

async function membersOf(app: App, cookie: string): Promise<MemberBody[]> {
  const res = await send(app, "GET", "/members", { cookie });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { members: MemberBody[] };
  return body.members;
}

describe("GET /members", () => {
  test("lists only the signed-in user's own organisation", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const alphaMembers = await membersOf(app, alpha);
      expect(alphaMembers.map(({ name, email, role }) => ({ name, email, role }))).toEqual([
        { name: ana.name, email: ana.email, role: "admin" },
      ]);
      expect(Number.isNaN(Date.parse(alphaMembers[0]?.joinedAt ?? ""))).toBe(false);
      expect((await membersOf(app, beta)).map((m) => m.email)).toEqual([ben.email]);
    });
  });

  test("is 401 without a session", async () => {
    await withRollback(async (tx) => {
      const { app } = await twoOrgs(tx);
      const res = await send(app, "GET", "/members");
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ status: "unauthenticated" });
    });
  });
});

describe("GET /members/{id}", () => {
  test("another organisation gets a 404, the same as for an unknown id", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const [anaMember] = await membersOf(app, alpha);
      const id = anaMember?.id ?? UNKNOWN_ID;
      await expectTenantIsolated(app, {
        path: `/members/${id}`,
        missingPath: `/members/${UNKNOWN_ID}`,
        owner: alpha,
        other: beta,
      });
      const res = await send(app, "GET", `/members/${id}`, { cookie: alpha });
      expect(await res.json()).toEqual(anaMember);
    });
  });

  test("is 404 not_found for an id that exists nowhere", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      const res = await send(app, "GET", `/members/${UNKNOWN_ID}`, { cookie: alpha });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ status: "not_found" });
    });
  });

  test("is 400 for an id that is not a uuid, and 401 before that without a session", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      const bad = await send(app, "GET", "/members/nope", { cookie: alpha });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ status: "invalid_request", fields: ["id"] });
      expect((await send(app, "GET", "/members/nope")).status).toBe(401);
      expect((await send(app, "GET", `/members/${UNKNOWN_ID}`)).status).toBe(401);
    });
  });
});

describe("member responses", () => {
  test("carry no org id, user id or internal field names (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const { app, alpha } = await twoOrgs(tx);
      const [anaMember] = await membersOf(app, alpha);
      const list = await (await send(app, "GET", "/members", { cookie: alpha })).text();
      const one = await (
        await send(app, "GET", `/members/${anaMember?.id ?? UNKNOWN_ID}`, { cookie: alpha })
      ).text();

      // Filtered here: apps/api reaches the tables only through @relay/db.
      const anaUser = (await tx.select().from(user)).find((row) => row.email === ana.email);
      const anaRow = (await tx.select().from(member)).find((row) => row.userId === anaUser?.id);
      expect(anaRow).toBeDefined();
      for (const text of [list, one]) {
        for (const hidden of ["orgId", "org_id", "organizationId", "userId", "user_id", "token"]) {
          expect(text).not.toContain(hidden);
        }
        expect(text).not.toContain(String(anaRow?.organizationId));
        expect(text).not.toContain(String(anaRow?.userId));
      }
    });
  });
});
