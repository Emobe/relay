// The job state machine (PRODUCT.md, Domain rules). Every status change, by a
// dispatcher or by the simulation, asks this module first. It only decides
// whether a move is allowed; writing the job and its event is the caller's job.

export const JOB_STATUSES = [
  "created",
  "assigned",
  "picked_up",
  "in_transit",
  "delivered",
  "failed",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

// Who makes a change: a signed-in dispatcher, or the simulation as "system".
export const ACTORS = ["dispatcher", "system"] as const;
export type Actor = (typeof ACTORS)[number];

export const FAILURE_REASONS = ["no_one_home", "access_problem", "refused"] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const JOB_ACTIONS = [
  "assign",
  "unassign",
  "cancel",
  "pick_up",
  "start_delivery",
  "deliver",
  "fail",
] as const;
export type JobActionType = (typeof JOB_ACTIONS)[number];

// A job's history: its creation, then each action taken on it.
export const JOB_EVENT_TYPES = ["create", ...JOB_ACTIONS] as const;
export type JobEventType = (typeof JOB_EVENT_TYPES)[number];

// The two services (PRODUCT.md). Same-day has a 2 hour window. Standard has an
// AM or PM window, half a shift: longer than Same-day and at most 6 hours.
// Windows are not tied to clock hours, because the demo runs whenever someone
// visits, day or night.
export const JOB_SERVICES = ["standard", "same_day"] as const;
export type JobService = (typeof JOB_SERVICES)[number];
export const SAME_DAY_WINDOW_MINUTES = 120;
export const STANDARD_WINDOW_MAX_MINUTES = 360;

// How long the window of an order a dispatcher creates is.
export const WINDOW_MINUTES: Record<JobService, number> = {
  standard: 240,
  same_day: SAME_DAY_WINDOW_MINUTES,
};

// Only a failure carries data: the reason it failed.
export type JobAction =
  { type: Exclude<JobActionType, "fail"> } | { type: "fail"; reason: FailureReason };

interface Rule {
  actor: Actor;
  from: readonly JobStatus[];
  to: JobStatus;
}

// Each action belongs to exactly one actor. The simulation never assigns, and
// a dispatcher can cancel only before pickup. Delivered, failed and cancelled
// are terminal: no action starts from them.
const RULES: Record<JobActionType, Rule> = {
  assign: { actor: "dispatcher", from: ["created"], to: "assigned" },
  unassign: { actor: "dispatcher", from: ["assigned"], to: "created" },
  cancel: { actor: "dispatcher", from: ["created", "assigned"], to: "cancelled" },
  pick_up: { actor: "system", from: ["assigned"], to: "picked_up" },
  start_delivery: { actor: "system", from: ["picked_up"], to: "in_transit" },
  deliver: { actor: "system", from: ["in_transit"], to: "delivered" },
  fail: { actor: "system", from: ["in_transit"], to: "failed" },
};

export type TransitionRefusal = "wrong_actor" | "invalid_from_status" | "reason_required";

export type TransitionResult =
  { ok: true; status: JobStatus } | { ok: false; code: TransitionRefusal };

// The status a job moves to when the actor takes the action, or why it may not.
export function transition(status: JobStatus, action: JobAction, actor: Actor): TransitionResult {
  const rule = RULES[action.type];
  if (rule.actor !== actor) return { ok: false, code: "wrong_actor" };
  if (!rule.from.includes(status)) return { ok: false, code: "invalid_from_status" };
  if (action.type === "fail" && !FAILURE_REASONS.includes(action.reason)) {
    return { ok: false, code: "reason_required" };
  }
  return { ok: true, status: rule.to };
}

// The actions the actor may take on a job in this status, in JOB_ACTIONS order.
export function allowedActions(status: JobStatus, actor: Actor): JobActionType[] {
  return JOB_ACTIONS.filter((type) => {
    const rule = RULES[type];
    return rule.actor === actor && rule.from.includes(status);
  });
}
