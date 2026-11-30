import { parseRealtimeMessage, type RealtimeMessage } from "@relay/shared/realtime";
import { Redis } from "ioredis";

export type Listener = (message: RealtimeMessage) => void;

export interface Realtime {
  // Returns the function that removes the listener again.
  subscribe(listener: Listener): () => void;
}

// One Redis subscriber per API process, however many browsers are connected.
// Each open event stream is a listener in memory. ioredis resubscribes on its
// own after Redis comes back.
export function createRealtime(redisUrl: string, channel: string) {
  const subscriber = new Redis(redisUrl);
  const listeners = new Set<Listener>();

  let down = false;

  // Logged once per outage, not on every reconnect attempt. A dropped socket
  // can carry an empty message, so the error's name stands in for it.
  subscriber.on("error", (error: Error) => {
    if (!down) console.error("realtime: redis error:", error.message || error.name);
    down = true;
  });
  subscriber.on("ready", () => {
    if (down) console.log("realtime: connected to redis again");
    down = false;
  });
  subscriber.on("message", (from: string, raw: string) => {
    if (from !== channel) return;
    const message = parseRealtimeMessage(raw);
    if (message === undefined) {
      console.error(`realtime: dropped an invalid message on "${channel}"`);
      return;
    }
    for (const listener of listeners) listener(message);
  });
  const subscribed = subscriber.subscribe(channel).then(
    () => undefined,
    (error: unknown) => {
      console.error("realtime: subscribe failed:", error instanceof Error ? error.message : error);
    },
  );

  const realtime: Realtime = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    realtime,
    // Settles once Redis has answered the subscribe. Tests wait on it so they
    // do not publish before anyone is listening.
    subscribed,
    close: async () => {
      listeners.clear();
      await subscriber.quit().catch(() => {
        subscriber.disconnect();
      });
    },
  };
}
