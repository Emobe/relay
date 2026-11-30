import { PING_JOB, type PingState } from "@relay/shared/queue";
import { Queue } from "bullmq";
import { withTimeout } from "./checks.ts";

export interface PingStatus {
  id: string;
  state: PingState;
  enqueuedAt: string;
  finishedAt?: string;
}

export interface Pings {
  enqueue(): Promise<PingStatus>;
  get(id: string): Promise<PingStatus | undefined>;
}

// A ping is only proof the round trip works, so Redis keeps it for an hour.
const KEEP_FOR = { age: 60 * 60 };

function toState(state: string): PingState {
  if (state === "active" || state === "completed" || state === "failed") return state;
  return "waiting";
}

// Reads the state before the job, so a job that finishes between the two reads
// shows its finish time rather than "completed" without one.
async function readStatus(queue: Queue, id: string): Promise<PingStatus | undefined> {
  const state = await queue.getJobState(id);
  if (state === "unknown") return undefined;
  const job = await queue.getJob(id);
  if (job === undefined) return undefined;
  const status: PingStatus = {
    id,
    state: toState(state),
    enqueuedAt: new Date(job.timestamp).toISOString(),
  };
  if (job.finishedOn !== undefined) status.finishedAt = new Date(job.finishedOn).toISOString();
  return status;
}

export function createPings(redisUrl: string, queueName: string) {
  // No offline queue, so once connected, commands fail at once while Redis is
  // down. Before the first connection BullMQ waits for Redis, and the timeout
  // around each call turns that wait into a 503.
  const queue = new Queue(queueName, {
    connection: { url: redisUrl, enableOfflineQueue: false },
  });
  queue.on("error", (error) => {
    console.error("queue: redis error:", error.message);
  });

  const pings: Pings = {
    // Reports the state at the moment of enqueueing. A worker may already have
    // taken it by the time the response arrives.
    async enqueue() {
      const id = crypto.randomUUID();
      const enqueuedAt = new Date();
      await withTimeout(async () => {
        await queue.add(
          PING_JOB,
          {},
          {
            jobId: id,
            timestamp: enqueuedAt.getTime(),
            removeOnComplete: KEEP_FOR,
            removeOnFail: KEEP_FOR,
          },
        );
      });
      return { id, state: "waiting", enqueuedAt: enqueuedAt.toISOString() };
    },
    async get(id) {
      let status: PingStatus | undefined;
      await withTimeout(async () => {
        status = await readStatus(queue, id);
      });
      return status;
    },
  };

  return { pings, close: () => queue.close() };
}
