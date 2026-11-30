import { z } from "zod";

// The Redis pub/sub channel the worker publishes system events on. The API
// subscribes once and fans each message out to every open event stream.
export const SYSTEM_CHANNEL = "relay:system";

// How often the worker publishes a heartbeat.
export const HEARTBEAT_INTERVAL_MS = 3000;

export const Heartbeat = z.object({ sentAt: z.iso.datetime() });
export type Heartbeat = z.infer<typeof Heartbeat>;

// One message on the channel. The event names the SSE event the API sends, and
// data is what the browser receives. Unknown fields are stripped on parse, so
// only the fields listed here ever leave the API.
export const RealtimeMessage = z.object({
  event: z.literal("heartbeat"),
  data: Heartbeat,
});
export type RealtimeMessage = z.infer<typeof RealtimeMessage>;

// Parses a raw channel message. Anything that is not valid JSON or does not
// match the schema is undefined, so a stray publish never reaches a browser.
export function parseRealtimeMessage(raw: string): RealtimeMessage | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const result = RealtimeMessage.safeParse(json);
  return result.success ? result.data : undefined;
}
