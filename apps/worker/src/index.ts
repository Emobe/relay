import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { SYSTEM_CHANNEL } from "@relay/shared/realtime";
import { env } from "./env.ts";
import { startHeartbeat } from "./heartbeat.ts";
import { createPingWorker, logPingWorker } from "./ping.ts";

const worker = createPingWorker(env.REDIS_URL, SYSTEM_QUEUE);
const heartbeat = startHeartbeat(env.REDIS_URL, SYSTEM_CHANNEL);
logPingWorker(worker, SYSTEM_QUEUE);

async function shutdown() {
  await Promise.all([worker.close(), heartbeat.stop()]);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
