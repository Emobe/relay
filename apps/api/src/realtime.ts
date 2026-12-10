import {
  ORG_CHANNEL_PATTERN,
  orgIdFromChannel,
  parseRealtimeMessage,
  type RealtimeMessage,
} from "@relay/shared/realtime";
import { Redis } from "ioredis";

export type Listener = (message: RealtimeMessage) => void;

export interface Realtime {
  // Listens for one organisation's stream: every system message, and the
  // messages on that org's own channel only (invariant 2). Returns the
  // function that removes the listener again.
  subscribe(orgId: string, listener: Listener): () => void;
}

// One Redis subscriber per API process, however many browsers are connected.
// Each open event stream is a listener in memory, kept under its org. ioredis
// resubscribes on its own after Redis comes back.
export function createRealtime(redisUrl: string, systemChannel: string) {
  const subscriber = new Redis(redisUrl);
  const listeners = new Map<string, Set<Listener>>();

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

  function parse(channel: string, raw: string) {
    const message = parseRealtimeMessage(raw);
    if (message === undefined) {
      console.error(`realtime: dropped an invalid message on "${channel}"`);
    }
    return message;
  }

  subscriber.on("message", (channel: string, raw: string) => {
    if (channel !== systemChannel) return;
    const message = parse(channel, raw);
    if (message === undefined) return;
    for (const forOrg of listeners.values()) for (const listener of forOrg) listener(message);
  });
  // The org id comes from the channel name, so a message only ever reaches
  // the streams of the org it was published for.
  subscriber.on("pmessage", (_pattern: string, channel: string, raw: string) => {
    const orgId = orgIdFromChannel(channel);
    const forOrg = orgId === undefined ? undefined : listeners.get(orgId);
    if (forOrg === undefined) return;
    const message = parse(channel, raw);
    if (message === undefined) return;
    for (const listener of forOrg) listener(message);
  });

  const subscribed = Promise.all([
    subscriber.subscribe(systemChannel),
    subscriber.psubscribe(ORG_CHANNEL_PATTERN),
  ]).then(
    () => undefined,
    (error: unknown) => {
      console.error("realtime: subscribe failed:", error instanceof Error ? error.message : error);
    },
  );

  const realtime: Realtime = {
    subscribe(orgId, listener) {
      let forOrg = listeners.get(orgId);
      if (forOrg === undefined) {
        forOrg = new Set();
        listeners.set(orgId, forOrg);
      }
      forOrg.add(listener);
      return () => {
        forOrg.delete(listener);
        if (forOrg.size === 0) listeners.delete(orgId);
      };
    },
  };

  return {
    realtime,
    // Settles once Redis has answered both subscribes. Tests wait on it so
    // they do not publish before anyone is listening.
    subscribed,
    close: async () => {
      listeners.clear();
      await subscriber.quit().catch(() => {
        subscriber.disconnect();
      });
    },
  };
}
