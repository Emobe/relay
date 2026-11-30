import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { env } from "./env.ts";
import { createPingWorker } from "./ping.ts";

const worker = createPingWorker(env.REDIS_URL, SYSTEM_QUEUE);

worker.on("ready", () => {
  console.log(`worker listening on queue "${SYSTEM_QUEUE}"`);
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

async function shutdown() {
  await worker.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
