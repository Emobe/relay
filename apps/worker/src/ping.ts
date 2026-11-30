import { PING_JOB, type PingResult } from "@relay/shared/queue";
import { type Job, Worker } from "bullmq";

export async function handlePing(job: Job): Promise<PingResult> {
  if (job.name !== PING_JOB) throw new Error(`unknown job: ${job.name}`);
  return Promise.resolve({ handledAt: new Date().toISOString() });
}

// A worker needs maxRetriesPerRequest null so its blocking reads keep retrying
// while Redis is away, instead of failing the worker.
export function createPingWorker(redisUrl: string, queueName: string): Worker<unknown, PingResult> {
  return new Worker<unknown, PingResult>(queueName, handlePing, {
    connection: { url: redisUrl, maxRetriesPerRequest: null },
  });
}
