import {
  type Actor,
  type FailureReason,
  type JobAction,
  type JobEventType,
  type JobStatus,
  transition,
} from "@relay/shared/jobs";

// A job's history, built one move at a time through the shared state machine
// (invariant 4), so the seed cannot write a history the app would refuse.

export interface PlannedEvent {
  type: JobEventType;
  failureReason: FailureReason | null;
  actor: Actor;
  occurredAt: Date;
}

export interface Step {
  action: JobAction;
  actor: Actor;
  at: Date;
}

export interface History {
  status: JobStatus;
  events: PlannedEvent[];
}

// Starts with the job's creation by the system (orders arrive from outside)
// and applies each step in turn. Throws on a move the state machine refuses.
export function buildHistory(createdAt: Date, steps: readonly Step[]): History {
  const events: PlannedEvent[] = [
    { type: "create", failureReason: null, actor: "system", occurredAt: createdAt },
  ];
  let status: JobStatus = "created";
  for (const { action, actor, at } of steps) {
    const result = transition(status, action, actor);
    if (!result.ok) {
      throw new Error(
        `seed history refused: ${action.type} by ${actor} from ${status} (${result.code})`,
      );
    }
    status = result.status;
    events.push({
      type: action.type,
      failureReason: action.type === "fail" ? action.reason : null,
      actor,
      occurredAt: at,
    });
  }
  return { status, events };
}
