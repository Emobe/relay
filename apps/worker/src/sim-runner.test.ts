import { describe, expect, jest, test } from "bun:test";
import type { OrgId } from "@relay/db/org-scope";
import type { AdvanceResult } from "@relay/db/sim";
import { parseRealtimeMessage, type RealtimeMessage } from "@relay/shared/realtime";
import { createTick, type SimDeps, startTicking } from "./sim-runner.ts";

const alpha = "11111111-1111-4111-8111-111111111111" as OrgId;
const beta = "22222222-2222-4222-8222-222222222222" as OrgId;
const jobId = "33333333-3333-4333-8333-333333333333";
const simulatedAt = new Date("2026-12-09T09:00:00.000Z");

const moved: AdvanceResult = {
  skipped: false,
  simulatedAt,
  changes: [{ id: jobId, status: "in_transit", at: new Date("2026-12-09T08:58:00.000Z") }],
};
const still: AdvanceResult = { skipped: false, simulatedAt, changes: [] };

interface Published {
  channel: string;
  message: RealtimeMessage;
}

function deps(results: Record<string, AdvanceResult | Error>, orgs = [alpha, beta]) {
  const published: Published[] = [];
  const advanced: { orgId: OrgId; speed: number }[] = [];
  const sim: SimDeps = {
    listOrgs: () => Promise.resolve(orgs),
    advance(orgId, speed) {
      advanced.push({ orgId, speed });
      const result = results[orgId] ?? still;
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
    publish(channel, message) {
      published.push({ channel, message });
      return Promise.resolve();
    },
  };
  return { sim, published, advanced };
}

// Keeps the runner's logs out of the test output.
function quiet() {
  return [
    jest.spyOn(console, "log").mockImplementation(() => undefined),
    jest.spyOn(console, "error").mockImplementation(() => undefined),
  ];
}

describe("a simulation tick", () => {
  test("advances every clocked org at the speed, and publishes changes on the org's channel", async () => {
    const [log] = quiet();
    try {
      const { sim, published, advanced } = deps({ [alpha]: moved });
      await createTick(sim)(10);

      expect(advanced).toEqual([
        { orgId: alpha, speed: 10 },
        { orgId: beta, speed: 10 },
      ]);
      expect(published).toEqual([
        {
          channel: `relay:org:${alpha}`,
          message: {
            event: "jobs",
            data: {
              simulatedAt: simulatedAt.toISOString(),
              jobs: [{ id: jobId, status: "in_transit" }],
            },
          },
        },
      ]);
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(`^sim: advanced org ${alpha} to .*: 1 job changes in \\d+ ms$`),
        ),
      );
    } finally {
      jest.restoreAllMocks();
    }
  });

  test("what it publishes parses to the same message, with no org id in it", async () => {
    quiet();
    try {
      const { sim, published } = deps({ [alpha]: moved });
      await createTick(sim)(1);
      const sent = JSON.stringify(published[0]?.message);
      expect(sent).not.toContain(alpha);
      expect(parseRealtimeMessage(sent)).toEqual(published[0]?.message);
    } finally {
      jest.restoreAllMocks();
    }
  });

  test("publishes nothing when an org did not move or was skipped", async () => {
    const { sim, published } = deps({ [alpha]: still, [beta]: { skipped: true } });
    await createTick(sim)(1);
    expect(published).toEqual([]);
  });

  test("one org failing is logged and the others still advance", async () => {
    const [, error] = quiet();
    try {
      const { sim, published } = deps({ [alpha]: new Error("boom"), [beta]: moved });
      await createTick(sim)(1);
      expect(published.map((p) => p.channel)).toEqual([`relay:org:${beta}`]);
      expect(error).toHaveBeenCalledWith(`sim: advance failed for org ${alpha}:`, "boom");
    } finally {
      jest.restoreAllMocks();
    }
  });

  test("a failed org list is logged and the tick ends", async () => {
    const [, error] = quiet();
    try {
      const { sim, advanced } = deps({});
      sim.listOrgs = () => Promise.reject(new Error("db down"));
      await createTick(sim)(1);
      expect(advanced).toEqual([]);
      expect(error).toHaveBeenCalledWith("sim: could not list orgs:", "db down");
    } finally {
      jest.restoreAllMocks();
    }
  });
});

describe("ticking", () => {
  test("ticks at once and on every interval, never two at a time, and stop waits for the one running", async () => {
    let started = 0;
    let finish: () => void = () => undefined;
    const tick = (speed: number) => {
      expect(speed).toBe(5);
      started++;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };

    const runner = startTicking(tick, 5, 20);
    expect(started).toBe(1);
    await Bun.sleep(70);
    // The first tick is still running, so the intervals since did not start another.
    expect(started).toBe(1);

    finish();
    await Bun.sleep(30);
    expect(started).toBe(2);

    let stopped = false;
    const stopping = runner.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(10);
    expect(stopped).toBe(false);
    finish();
    await stopping;
    await Bun.sleep(50);
    expect(started).toBe(2);
  });
});
