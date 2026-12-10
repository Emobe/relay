import type { OrgId } from "@relay/db/org-scope";
import type { AdvanceResult } from "@relay/db/sim";
import { orgChannel, type RealtimeMessage } from "@relay/shared/realtime";
import { Redis } from "ioredis";

// The local runner (ADR 0005, Local runner). Every few seconds it advances each
// org that has a clock to its simulated now, at the configured speed, and
// publishes what moved on the org's own channel. Hosted, nothing runs this:
// the API catches up on request instead. The clock row lock in advanceOrg
// makes two runners, or a runner and a catch-up, take turns.

export const SIM_INTERVAL_MS = 3000;

export interface SimDeps {
  listOrgs: () => Promise<OrgId[]>;
  advance: (orgId: OrgId, speed: number) => Promise<AdvanceResult>;
  // Resolves whether or not the message went out: a dropped publish loses
  // nothing, because the database holds the state (invariant 6).
  publish: (channel: string, message: RealtimeMessage) => Promise<void>;
  now?: () => number;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// One pass over every clocked org, one org at a time. One org failing is
// logged and the rest still run.
export function createTick({ listOrgs, advance, publish, now = Date.now }: SimDeps) {
  async function advanceOne(orgId: OrgId, speed: number) {
    const startedAt = now();
    const result = await advance(orgId, speed);
    if (result.skipped || result.changes.length === 0) return;
    console.log(
      `sim: advanced org ${orgId} to ${result.simulatedAt.toISOString()}: ` +
        `${String(result.changes.length)} job changes in ${String(now() - startedAt)} ms`,
    );
    await publish(orgChannel(orgId), {
      event: "jobs",
      data: {
        simulatedAt: result.simulatedAt.toISOString(),
        jobs: result.changes.map((change) => ({ id: change.id, status: change.status })),
      },
    });
  }

  return async function tick(speed: number) {
    let orgs: OrgId[];
    try {
      orgs = await listOrgs();
    } catch (error) {
      console.error("sim: could not list orgs:", message(error));
      return;
    }
    for (const orgId of orgs) {
      try {
        await advanceOne(orgId, speed);
      } catch (error) {
        console.error(`sim: advance failed for org ${orgId}:`, message(error));
      }
    }
  };
}

export interface SimRunner {
  // Waits for a tick in flight before resolving.
  stop(): Promise<void>;
}

// Runs a tick now and on every interval. A tick still running when the next
// is due is not doubled up: that one is skipped.
export function startTicking(
  tick: (speed: number) => Promise<void>,
  speed: number,
  intervalMs = SIM_INTERVAL_MS,
): SimRunner {
  let running: Promise<void> | undefined;

  function run() {
    if (running !== undefined) return;
    running = tick(speed).finally(() => {
      running = undefined;
    });
  }

  run();
  const timer = setInterval(run, intervalMs);

  return {
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}

// Publishes realtime messages, dropping them while Redis is down and logging
// that once per outage.
export function createPublisher(redisUrl: string) {
  // No offline queue, so a publish fails at once while Redis is down instead
  // of piling up and arriving late.
  const redis = new Redis(redisUrl, { enableOfflineQueue: false });
  let failing = false;

  redis.on("error", (error: Error) => {
    if (!failing) console.error("sim: redis error:", error.message || error.name);
    failing = true;
  });

  return {
    async publish(channel: string, realtime: RealtimeMessage) {
      try {
        await redis.publish(channel, JSON.stringify(realtime));
        if (failing) console.log("sim: publishing again");
        failing = false;
      } catch (error) {
        if (!failing) console.error("sim: publish failed:", message(error));
        failing = true;
      }
    },
    async close() {
      await redis.quit().catch(() => {
        redis.disconnect();
      });
    },
  };
}
