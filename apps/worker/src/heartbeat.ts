import { HEARTBEAT_INTERVAL_MS, type RealtimeMessage } from "@relay/shared/realtime";
import { Redis } from "ioredis";

export interface Heartbeat {
  stop(): Promise<void>;
}

// Publishes a heartbeat now and then on every interval. A heartbeat is only a
// sign of life, so one missed while Redis is down is dropped, not retried.
export function startHeartbeat(
  redisUrl: string,
  channel: string,
  intervalMs = HEARTBEAT_INTERVAL_MS,
): Heartbeat {
  // No offline queue, so publishes fail at once while Redis is down instead of
  // piling up and arriving in a burst when it comes back.
  const redis = new Redis(redisUrl, { enableOfflineQueue: false });
  let failing = false;

  // Logged once per outage, not on every tick.
  redis.on("error", (error: Error) => {
    if (!failing) console.error("heartbeat: redis error:", error.message || error.name);
    failing = true;
  });

  async function publish() {
    const message: RealtimeMessage = {
      event: "heartbeat",
      data: { sentAt: new Date().toISOString() },
    };
    try {
      await redis.publish(channel, JSON.stringify(message));
      if (failing) console.log("heartbeat: publishing again");
      failing = false;
    } catch (error) {
      if (!failing) {
        console.error("heartbeat: publish failed:", error instanceof Error ? error.message : error);
      }
      failing = true;
    }
  }

  redis.once("ready", () => void publish());
  const timer = setInterval(() => void publish(), intervalMs);

  return {
    async stop() {
      clearInterval(timer);
      await redis.quit().catch(() => {
        redis.disconnect();
      });
    },
  };
}
