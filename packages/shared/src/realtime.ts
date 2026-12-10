import { z } from "zod";
import { JOB_STATUSES } from "./jobs.ts";

// The Redis pub/sub channel the worker publishes system events on. The API
// subscribes once and fans each message out to every open event stream.
export const SYSTEM_CHANNEL = "relay:system";

// Each organisation's simulation changes go on a channel of its own (ADR 0005,
// Local runner). The org id lives only in the channel name, never in a payload
// (invariant 8). The API subscribes to the pattern and sends each message only
// to that org's event streams.
const ORG_CHANNEL_PREFIX = "relay:org:";
export const ORG_CHANNEL_PATTERN = `${ORG_CHANNEL_PREFIX}*`;

export function orgChannel(orgId: string): string {
  return `${ORG_CHANNEL_PREFIX}${orgId}`;
}

// The org id in an org channel's name, or undefined for any other channel.
export function orgIdFromChannel(channel: string): string | undefined {
  if (!channel.startsWith(ORG_CHANNEL_PREFIX)) return undefined;
  const orgId = channel.slice(ORG_CHANNEL_PREFIX.length);
  return orgId === "" ? undefined : orgId;
}

// How often the worker publishes a heartbeat.
export const HEARTBEAT_INTERVAL_MS = 3000;

export const Heartbeat = z.object({ sentAt: z.iso.datetime() });
export type Heartbeat = z.infer<typeof Heartbeat>;

// Jobs the simulation moved on, as of the org's simulated time.
export const JobChanges = z.object({
  simulatedAt: z.iso.datetime(),
  jobs: z.array(z.object({ id: z.uuid(), status: z.enum(JOB_STATUSES) })),
});
export type JobChanges = z.infer<typeof JobChanges>;

// One message on a channel. The event names the SSE event the API sends, and
// data is what the browser receives. Unknown fields are stripped on parse, so
// only the fields listed here ever leave the API.
export const RealtimeMessage = z.discriminatedUnion("event", [
  z.object({ event: z.literal("heartbeat"), data: Heartbeat }),
  z.object({ event: z.literal("jobs"), data: JobChanges }),
]);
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
