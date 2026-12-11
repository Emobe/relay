import { describe, expect, test } from "bun:test";
import type { Database } from "@relay/db/client";
import { BATCH_SIZE, MAX_WAITING } from "@relay/db/new-orders";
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
const newKey = () => crypto.randomUUID();

interface SummaryBody {
  id: string;
  reference: string;
  status: string;
}

const press = (app: App, cookie: string, key: string | undefined = newKey(), body?: unknown) =>
  send(app, "POST", "/jobs/new-orders", { body, cookie, origin: WEB_ORIGIN, idempotencyKey: key });

async function brought(res: Response): Promise<SummaryBody[]> {
  expect(res.status).toBe(201);
  return ((await res.json()) as { jobs: SummaryBody[] }).jobs;
}

async function idsOf(app: App, cookie: string) {
  const res = await send(app, "GET", "/jobs?limit=100", { cookie });
  return ((await res.json()) as { jobs: SummaryBody[] }).jobs.map((row) => row.id).sort();
}

// Presses until one is not a 201. Windows near Leeds midnight can fall on the
// next day, which has a limit of its own, so this does not count presses.
async function pressUntilRefused(app: App, cookie: string): Promise<Response> {
  for (let presses = 0; presses <= (2 * MAX_WAITING) / BATCH_SIZE + 1; presses += 1) {
    const res = await press(app, cookie);
    if (res.status !== 201) return res;
  }
  throw new Error("never refused");
}

const sorted = (jobs: SummaryBody[]) => jobs.map((row) => row.id).sort();

describe("POST /jobs/new-orders", () => {
  test("brings in a batch, each job as GET /jobs gives it", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const jobs = await brought(await press(app, cookie));
      expect(jobs).toHaveLength(BATCH_SIZE);
      for (const row of jobs) {
        expect(row).toMatchObject({ service: "same_day", status: "created", driver: null });
      }

      const listed = await send(app, "GET", "/jobs?status=created&limit=100", { cookie });
      const listedJobs = ((await listed.json()) as { jobs: SummaryBody[] }).jobs;
      for (const row of jobs) expect(listedJobs).toContainEqual(row);

      const [first] = jobs;
      if (first === undefined) throw new Error("no orders");
      const detail = await send(app, "GET", `/jobs/${first.id}`, { cookie });
      expect(await detail.json()).toMatchObject({
        ...first,
        events: [{ type: "create", actor: "dispatcher", dispatcherName: ana.name }],
      });
    });
  });

  test("a retry with its key is 201 with the same batch; another use of the key is 422", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const key = newKey();
      const first = await brought(await press(app, cookie, key));
      expect(await brought(await press(app, cookie, key))).toEqual(first);
      expect(await idsOf(app, cookie)).toEqual(sorted(first));

      const create = await send(app, "POST", "/jobs", {
        body: {
          service: "same_day",
          windowStartsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          customerName: "Test Customer",
          address: "2 Test Road, Leeds",
          postcode: "LS6 2AB",
        },
        cookie,
        origin: WEB_ORIGIN,
        idempotencyKey: key,
      });
      expect(create.status).toBe(422);
      expect(await create.json()).toEqual({ status: "idempotency_key_reused" });
    });
  });

  test("409 too_many_waiting once the day has enough unassigned jobs", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const res = await pressUntilRefused(app, cookie);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ status: "refused", reason: "too_many_waiting" });
    });
  });

  test("400 for a missing or bad key; a body is ignored", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const cookie = await signUp(app, ana);
      const noKey = await send(app, "POST", "/jobs/new-orders", { cookie, origin: WEB_ORIGIN });
      for (const res of [noKey, await press(app, cookie, "nope")]) {
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          status: "invalid_request",
          fields: ["idempotency-key"],
        });
      }
      expect(await idsOf(app, cookie)).toEqual([]);
      await brought(await press(app, cookie, newKey(), { count: 1000 }));
      expect(await idsOf(app, cookie)).toHaveLength(BATCH_SIZE);
    });
  });

  test("401 without a session", async () => {
    // Never reaches the database.
    const app = appFor(signedOut, {} as Database);
    const res = await send(app, "POST", "/jobs/new-orders", {
      origin: WEB_ORIGIN,
      idempotencyKey: newKey(),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ status: "unauthenticated" });
  });

  test("403 from a page on another origin", async () => {
    const app = appFor(signedOut, {} as Database);
    const res = await send(app, "POST", "/jobs/new-orders", {
      origin: "https://elsewhere.example",
      idempotencyKey: newKey(),
    });
    expect(res.status).toBe(403);
  });

  test("carries no org id, user id, tracking token or location (invariant 8)", async () => {
    await withRollback(async (tx) => {
      const app = appOn(tx);
      const res = await press(app, await signUp(app, ana));
      const text = await res.text();
      for (const hidden of ["org", "userId", "jobId", "tracking", "location", "createdAt"]) {
        expect(text).not.toContain(hidden);
      }
    });
  });
});

describe("tenancy", () => {
  test("another organisation gets a 404 for each job, the same as an unknown one", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const jobs = await brought(await press(app, alpha));
      for (const { id } of jobs) {
        await expectTenantIsolated(app, {
          path: `/jobs/${id}`,
          missingPath: `/jobs/${UNKNOWN_ID}`,
          owner: alpha,
          other: beta,
        });
      }
      expect(await idsOf(app, beta)).toEqual([]);
    });
  });

  test("the same key in two organisations makes a batch in each", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      const key = newKey();
      const alphas = await brought(await press(app, alpha, key));
      const betas = await brought(await press(app, beta, key));
      expect(await idsOf(app, alpha)).toEqual(sorted(alphas));
      expect(await idsOf(app, beta)).toEqual(sorted(betas));
      expect(sorted(alphas)).not.toEqual(sorted(betas));
    });
  });

  test("one organisation's waiting jobs do not count against another's", async () => {
    await withRollback(async (tx) => {
      const { app, alpha, beta } = await twoOrgs(tx);
      expect((await pressUntilRefused(app, alpha)).status).toBe(409);
      await brought(await press(app, beta));
    });
  });
});
