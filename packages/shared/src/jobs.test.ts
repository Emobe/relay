import { describe, expect, test } from "bun:test";
import {
  ACTORS,
  allowedActions,
  FAILURE_REASONS,
  JOB_ACTIONS,
  JOB_STATUSES,
  transition,
  type Actor,
  type FailureReason,
  type JobAction,
  type JobActionType,
  type JobStatus,
  type TransitionResult,
} from "./jobs.ts";

// The spec, written out by hand from PRODUCT.md rather than read from jobs.ts.
const OWNER: Record<JobActionType, Actor> = {
  assign: "dispatcher",
  unassign: "dispatcher",
  cancel: "dispatcher",
  pick_up: "system",
  start_delivery: "system",
  deliver: "system",
  fail: "system",
};

// Every allowed move. Anything not listed here must be refused.
const ALLOWED: [JobStatus, JobActionType, JobStatus][] = [
  ["created", "assign", "assigned"],
  ["assigned", "unassign", "created"],
  ["created", "cancel", "cancelled"],
  ["assigned", "cancel", "cancelled"],
  ["assigned", "pick_up", "picked_up"],
  ["picked_up", "start_delivery", "in_transit"],
  ["in_transit", "deliver", "delivered"],
  ["in_transit", "fail", "failed"],
];

function actionOf(type: JobActionType): JobAction {
  return type === "fail" ? { type, reason: "no_one_home" } : { type };
}

function allowedTo(status: JobStatus, type: JobActionType): JobStatus | undefined {
  return ALLOWED.find(([from, action]) => from === status && action === type)?.[2];
}

describe("transition", () => {
  for (const status of JOB_STATUSES) {
    for (const type of JOB_ACTIONS) {
      for (const actor of ACTORS) {
        const to = allowedTo(status, type);
        const expected: TransitionResult =
          OWNER[type] !== actor
            ? { ok: false, code: "wrong_actor" }
            : to === undefined
              ? { ok: false, code: "invalid_from_status" }
              : { ok: true, status: to };
        const label = expected.ok ? `to ${expected.status}` : `refused: ${expected.code}`;

        test(`${actor} ${type} from ${status} is ${label}`, () => {
          expect(transition(status, actionOf(type), actor)).toEqual(expected);
        });
      }
    }
  }

  test("a failure with each listed reason is allowed", () => {
    for (const reason of FAILURE_REASONS) {
      expect(transition("in_transit", { type: "fail", reason }, "system")).toEqual({
        ok: true,
        status: "failed",
      });
    }
  });

  test("a failure without a reason is refused", () => {
    const missing = { type: "fail" } as JobAction;
    expect(transition("in_transit", missing, "system")).toEqual({
      ok: false,
      code: "reason_required",
    });
  });

  test("a failure with an unknown reason is refused", () => {
    const unknown = { type: "fail", reason: "lost" as FailureReason } as JobAction;
    expect(transition("in_transit", unknown, "system")).toEqual({
      ok: false,
      code: "reason_required",
    });
  });

  test("the system can never assign", () => {
    for (const status of JOB_STATUSES) {
      expect(transition(status, { type: "assign" }, "system")).toEqual({
        ok: false,
        code: "wrong_actor",
      });
    }
  });
});

describe("allowedActions", () => {
  const dispatcher: Record<JobStatus, JobActionType[]> = {
    created: ["assign", "cancel"],
    assigned: ["unassign", "cancel"],
    picked_up: [],
    in_transit: [],
    delivered: [],
    failed: [],
    cancelled: [],
  };
  const system: Record<JobStatus, JobActionType[]> = {
    created: [],
    assigned: ["pick_up"],
    picked_up: ["start_delivery"],
    in_transit: ["deliver", "fail"],
    delivered: [],
    failed: [],
    cancelled: [],
  };

  for (const status of JOB_STATUSES) {
    test(`from ${status}`, () => {
      expect(allowedActions(status, "dispatcher")).toEqual(dispatcher[status]);
      expect(allowedActions(status, "system")).toEqual(system[status]);
    });
  }
});
