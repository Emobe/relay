import { createDb } from "@relay/db/client";
import { advanceOrg, clockedOrgs } from "@relay/db/sim";
import { SYSTEM_QUEUE } from "@relay/shared/queue";
import { SYSTEM_CHANNEL } from "@relay/shared/realtime";
import { env } from "./env.ts";
import { startHeartbeat } from "./heartbeat.ts";
import { createPingWorker, logPingWorker } from "./ping.ts";
import { createPublisher, createTick, startTicking } from "./sim-runner.ts";

const worker = createPingWorker(env.REDIS_URL, SYSTEM_QUEUE);
const heartbeat = startHeartbeat(env.REDIS_URL, SYSTEM_CHANNEL);
logPingWorker(worker, SYSTEM_QUEUE);

const { db, close: closeDb } = createDb(env.DATABASE_URL);
const publisher = createPublisher(env.REDIS_URL);
const tick = createTick({
  listOrgs: () => clockedOrgs(db),
  advance: (orgId, speed) => advanceOrg(db, orgId, { minIntervalMs: 0, speed }),
  publish: (channel, message) => publisher.publish(channel, message),
});
const sim = startTicking(tick, env.SIM_SPEED);
console.log(`sim: advancing every clocked org at speed ${String(env.SIM_SPEED)}`);

async function shutdown() {
  await Promise.all([worker.close(), heartbeat.stop(), sim.stop()]);
  await Promise.all([publisher.close(), closeDb()]);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
