import { z } from "zod";

// One queue for system jobs. The API enqueues onto it and the worker consumes it.
export const SYSTEM_QUEUE = "system";

export const PING_JOB = "ping";

// What the worker returns for a ping: the time it handled the job.
export const PingResult = z.object({ handledAt: z.iso.datetime() });
export type PingResult = z.infer<typeof PingResult>;

// The public states of a ping. BullMQ's other states (delayed, prioritized,
// waiting-children) never apply to a ping, so they read as waiting.
export const PingState = z.enum(["waiting", "active", "completed", "failed"]);
export type PingState = z.infer<typeof PingState>;
