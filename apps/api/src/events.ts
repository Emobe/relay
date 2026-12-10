import type { SSEStreamingApi } from "hono/streaming";
import type { Realtime } from "./realtime.ts";

// Bun.serve closes a connection after 10 seconds without data, so a comment
// line goes out more often than that even when no event does.
export const KEEP_ALIVE_MS = 5000;

// How long the browser waits before reconnecting after the stream drops.
const RETRY_MS = 3000;

// Writes every realtime message for the client's org to it until it goes away.
// Only the parsed data is written, so nothing beyond the schema's fields leaves
// the API.
export async function streamEvents(
  stream: SSEStreamingApi,
  realtime: Realtime,
  orgId: string,
): Promise<void> {
  // Everything is set up before the first write, because a write only resolves
  // once the client has read it: the client could leave, or an event arrive,
  // in between.
  const gone = new Promise<void>((resolve) => {
    stream.onAbort(resolve);
  });
  const unsubscribe = realtime.subscribe(orgId, (message) => {
    void stream.writeSSE({ event: message.event, data: JSON.stringify(message.data) });
  });
  const keepAlive = setInterval(() => void stream.write(": keep-alive\n\n"), KEEP_ALIVE_MS);

  try {
    // The first bytes go out at once, so the browser and any proxy see the
    // stream open without waiting for the first heartbeat. A block with no
    // data line sets the retry time without dispatching an event.
    await stream.write(`retry: ${String(RETRY_MS)}\n: connected\n\n`);
    await gone;
  } finally {
    clearInterval(keepAlive);
    unsubscribe();
  }
}
