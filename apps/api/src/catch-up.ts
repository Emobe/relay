import type { OrgId } from "@relay/db/org-scope";
import type { AdvanceResult } from "@relay/db/sim";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./app-env.ts";

// The hosted catch-up (ADR 0005, Hosted catch-up). Before a route that shows
// the simulation, the signed-in org is advanced to its simulated now. Hosted,
// nothing runs in the background, so this is what moves the jobs on.
//
// Two guards keep it cheap. In this process, an org caught up less than
// intervalMs ago is not even asked of the database, and requests that arrive
// while a catch-up runs wait for that one instead of starting their own.
// Across processes, advanceOrg's clock row lock and its own minIntervalMs do
// the same.

export const CATCH_UP_INTERVAL_MS = 30_000;

export type Advance = (orgId: OrgId) => Promise<AdvanceResult>;

export interface CatchUp {
  // Never rejects: a failed catch-up is logged and the request carries on
  // with what is stored, so the simulation never takes a screen down.
  run(orgId: OrgId): Promise<void>;
}

export interface CatchUpOptions {
  intervalMs?: number;
  now?: () => number;
}

function report(orgId: OrgId, result: AdvanceResult, ms: number) {
  if (result.skipped) return;
  console.log(
    `sim: caught up org ${orgId} to ${result.simulatedAt.toISOString()}: ` +
      `${String(result.changes.length)} job changes in ${String(ms)} ms`,
  );
}

export function createCatchUp(
  advance: Advance,
  { intervalMs = CATCH_UP_INTERVAL_MS, now = Date.now }: CatchUpOptions = {},
): CatchUp {
  // When each org's last catch-up started, and the one running now.
  const started = new Map<OrgId, number>();
  const running = new Map<OrgId, Promise<void>>();

  async function catchUp(orgId: OrgId, startedAt: number) {
    try {
      report(orgId, await advance(orgId), now() - startedAt);
    } catch (error) {
      console.error(
        `sim: catch-up failed for org ${orgId}:`,
        error instanceof Error ? error.message : error,
      );
    } finally {
      running.delete(orgId);
    }
  }

  return {
    run(orgId) {
      const inFlight = running.get(orgId);
      if (inFlight !== undefined) return inFlight;
      const at = now();
      const last = started.get(orgId);
      if (last !== undefined && at - last < intervalMs) return Promise.resolve();

      started.set(orgId, at);
      const done = catchUp(orgId, at);
      running.set(orgId, done);
      return done;
    },
  };
}

// After requireSession: catches the principal's org up, then runs the route.
export function catchUpOrg(catchUp: CatchUp) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await catchUp.run(c.get("principal").orgId);
    await next();
  });
}
