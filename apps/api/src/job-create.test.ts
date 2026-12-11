import { describe, expect, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { withRollback } from "@relay/db/testing";
import {
  ana,
  type App,
  appFor,
  appOn,
  expectTenantIsolated,
  send,
  signUp,
  twoOrgs,
} from "./tenancy-testing.ts";
import { signedOut, WEB_ORIGIN } from "./testing.ts";

// Integration: needs the Compose Postgres (docker compose up -d --wait).

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const HOUR = 60 * 60_000;
const newKey = () => crypto.randomUUID();
// The route runs on the wall clock. An hour from now is always today or
// tomorrow in Leeds.
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

const order = () => ({
  service: "same_day",
  windowStartsAt: fromNow(1),
  customerName: "Test Customer",
  address: "2 Test Road, Leeds",
  postcode: "LS6 2AB",
});

interface DetailBody {
  id: string;
  reference: string;
}

const post = (app: App, cookie: string, body: unknown, key: string | undefined = newKey()) =>
  send(app, "POST", "/jobs", { body, cookie, origin: WEB_ORIGIN, idempotencyKey: key });

async function created(res: Response): Promise<DetailBody> {
  expect(res.status).toBe(201);
  return (await res.json()) as DetailBody;
}

async function idsOf(app: App, cookie: string) {
  const res = await send(app, "GET", "/jobs", { cookie });
  return ((await res.json()) as { jobs: DetailBody[] }).jobs.map((row) => row.id);
}

describe("POST /jobs", () => {
  test("creates the job and answers with it, as GET /jobs/{id} gives it", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const asked = order();
      const body = await created(
        await post(app, cookie, {
          ...asked,
          customerName: "  Test Customer ",
          postcode: " ls62ab",
        }),
      );
      expect(body).toMatchObject({
        ...asked,
        windowEndsAt: new Date(new Date(asked.windowStartsAt).getTime() + 2 * HOUR).toISOString(),
        status: "created",
        driver: null,
        scheduledStopAt: null,
        events: [{ type: "create", actor: "dispatcher", dispatcherName: ana.name }],
      });
      expect(body.reference).toMatch(/^NL-\d{8}-0001$/);

      const read = await send(app, "GET", `/jobs/${body.id}`, { cookie });
      expect(await read.json()).toEqual(body);
      const found = await send(app, "GET", `/jobs?search=${body.reference}`, { cookie });
      expect(await found.json()).toMatchObject({ jobs: [{ id: body.id }] });
    });
  });

  test("a retry with its key is 201 with the same job; another use of the key is 422", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const key = newKey();
      const asked = order();
      const first = await created(await post(app, cookie, asked, key));
      expect(await created(await post(app, cookie, asked, key))).toEqual(first);

      const other = await post(app, cookie, { ...asked, customerName: "Someone Else" }, key);
      expect(other.status).toBe(422);
      expect(await other.json()).toEqual({ status: "idempotency_key_reused" });
      expect(await idsOf(app, cookie)).toEqual([first.id]);
    });
  });

  test("409 with the reason for a window that cannot be chosen", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      for (const [hours, reason] of [
        [-1, "window_passed"],
        [72, "too_far_ahead"],
      ] as const) {
        const res = await post(app, cookie, { ...order(), windowStartsAt: fromNow(hours) });
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ status: "refused", reason });
      }
      expect(await idsOf(app, cookie)).toEqual([]);
    });
  });

  test("400 naming each bad field, or the key", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const cases: [field: string, values: unknown[]][] = [
        ["service", ["express", 1, undefined]],
        [
          "windowStartsAt",
          ["soon", "2026-12-02", "2026-02-30T09:00:00Z", "2026-12-02T09:00:00+01:00", undefined],
        ],
        ["customerName", ["", "  ", "a".repeat(101), "nul\0", "two\nlines", undefined]],
        ["address", ["", "  ", "a".repeat(201), "nul\0", undefined]],
        ["postcode", ["", "M1 1AA", "LS29 8DQ", "LS6", "LS6 2AB".padEnd(21), 6, undefined]],
      ];
      for (const [field, values] of cases) {
        for (const value of values) {
          const res = await post(app, cookie, { ...order(), [field]: value });
          expect(res.status).toBe(400);
          expect(await res.json()).toEqual({ status: "invalid_request", fields: [field] });
        }
      }

      const several = await post(app, cookie, { ...order(), service: "", postcode: "" });
      expect(await several.json()).toEqual({
        status: "invalid_request",
        fields: ["service", "postcode"],
      });

      const noKey = await send(app, "POST", "/jobs", {
        body: order(),
        cookie,
        origin: WEB_ORIGIN,
      });
      for (const res of [noKey, await post(app, cookie, order(), "nope")]) {
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          status: "invalid_request",
          fields: ["idempotency-key"],
        });
      }
      expect(await idsOf(app, cookie)).toEqual([]);
    });
  });

  test("401 without a session, before any check of the request", async () => {
    // Never reaches the database.
    const app = appFor(signedOut, {} as Database);
    const res = await send(app, "POST", "/jobs", { origin: WEB_ORIGIN, body: {} });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ status: "unauthenticated" });
  });

  test("403 from a page on another origin", async () => {
    const app = appFor(signedOut, {} as Database);
    const res = await send(app, "POST", "/jobs", {
      origin: "https://elsewhere.example",
      body: order(),
    });
    expect(res.status).toBe(403);
  });

  test("carries no org id, user id, tracking token or location (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const res = await post(app, await signUp(app, ana), order());
      const text = await res.text();
      for (const hidden of ["org", "userId", "jobId", "tracking", "location", "createdAt"]) {
        expect(text).not.toContain(hidden);
      }
    });
  });
});

describe("tenancy", () => {
  test("another organisation gets a 404 for the job, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const { id } = await created(await post(app, alpha, order()));
      await expectTenantIsolated(app, {
        path: `/jobs/${id}`,
        missingPath: `/jobs/${UNKNOWN_ID}`,
        owner: alpha,
        other: beta,
      });
      expect(await idsOf(app, beta)).toEqual([]);
    });
  });

  test("the same key in two organisations makes a job in each, numbered on its own", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const key = newKey();
      const asked = order();
      const alphas = await created(await post(app, alpha, asked, key));
      const betas = await created(await post(app, beta, asked, key));
      expect(betas.id).not.toBe(alphas.id);
      expect(betas.reference).toBe(alphas.reference);
      expect(await idsOf(app, alpha)).toEqual([alphas.id]);
      expect(await idsOf(app, beta)).toEqual([betas.id]);
    });
  });

  test("an organisation or user named in the body changes nothing", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const { id } = await created(
        await post(app, alpha, {
          ...order(),
          orgId: UNKNOWN_ID,
          userId: UNKNOWN_ID,
          id: UNKNOWN_ID,
        }),
      );
      expect(id).not.toBe(UNKNOWN_ID);
      expect(await idsOf(app, alpha)).toEqual([id]);
      expect(await idsOf(app, beta)).toEqual([]);
    });
  });
});
