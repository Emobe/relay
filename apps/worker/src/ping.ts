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

// Logs what the worker does, for this process and the hosted API's.
export function logPingWorker(worker: Worker<unknown, PingResult>, queueName: string) {
  worker.on("ready", () => {
    console.log(`worker listening on queue "${queueName}"`);
  });
  worker.on("completed", (job) => {
    console.log(`worker: ${job.name} ${String(job.id)} completed`);
  });
  worker.on("failed", (job, error) => {
    console.error(`worker: ${job?.name ?? "job"} ${String(job?.id)} failed:`, error.message);
  });
  // Without a listener an unreachable Redis would crash the process. Log it and
  // let ioredis keep reconnecting.
  worker.on("error", (error) => {
    console.error("worker: redis error:", error.message);
  });
}
