import { describe, expect, test } from "bun:test";
import { type JobStatus, transition } from "@relay/shared/jobs";
import { NOMINAL_STOP_MINUTES, stopDraw } from "@relay/sim/outcome";
import { SEED } from "@relay/sim/random";
import { loadRoutes, metresBetween, pointAlong } from "@relay/sim/routes";
import { nextStopAt } from "@relay/sim/schedule";
import { addDays, leedsDay, leedsMidnight } from "./leeds-time.ts";
import { DAYS_AHEAD, HISTORY_DAYS, type PlannedJob, planSeed, VAN_COUNT } from "./plan.ts";

const TODAY = "2026-12-02";
const TOMORROW = addDays(TODAY, 1);
const DAY_MS = 24 * 60 * 60_000;
const NOW = new Date("2026-12-02T12:00:00Z");
const routes = await loadRoutes();
const plan = planSeed({ now: NOW, routes });
const todays = plan.jobs.filter((job) => job.day === TODAY);
const tomorrows = plan.jobs.filter((job) => job.day === TOMORROW);
const open = plan.jobs.filter((job) => job.day >= TODAY);
const past = plan.jobs.filter((job) => job.day < TODAY);
const MINUTE = 60_000;
const minutesBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / MINUTE;
const lastEventAt = (job: PlannedJob) => job.events.at(-1)?.occurredAt ?? job.createdAt;

describe("planSeed", () => {
  test("the same time gives the same plan, another day another", () => {
    expect(planSeed({ now: NOW, routes })).toEqual(plan);
    const later = planSeed({ now: new Date(NOW.getTime() + DAY_MS), routes, historyDays: 0 });
    expect(later.jobs.filter((job) => job.day === TOMORROW)).not.toEqual(tomorrows);
  });

  test("a past day is the same whichever day the seed runs", () => {
    const later = planSeed({ now: new Date(NOW.getTime() + DAY_MS), routes });
    const yesterday = addDays(TODAY, -1);
    const pick = (jobs: PlannedJob[]) => jobs.filter((job) => job.day === yesterday);
    expect(pick(later.jobs)).toEqual(pick(plan.jobs));
  });

  test("tomorrow is planned as it will be once it is today, but ordered before today began", () => {
    const later = planSeed({ now: new Date(NOW.getTime() + DAY_MS), routes, historyDays: 0 });
    const asToday = later.jobs.filter((job) => job.day === TOMORROW);
    const shape = (jobs: PlannedJob[]) =>
      jobs.map((job) => ({
        ...job,
        createdAt: null,
        events: job.events.map((event) => [event.type, event.actor]),
      }));
    expect(shape(tomorrows)).toEqual(shape(asToday));
    expect(tomorrows.map((job) => job.createdAt.getTime() + DAY_MS)).toEqual(
      asToday.map((job) => job.createdAt.getTime()),
    );
  });

  test("one depot, 12 drivers and vans, a shift each from 90 days back to tomorrow", () => {
    const days = HISTORY_DAYS + 1 + DAYS_AHEAD;
    expect(plan.vans).toHaveLength(VAN_COUNT);
    expect(new Set(plan.vans.map((van) => van.driverName)).size).toBe(VAN_COUNT);
    expect(new Set(plan.vans.map((van) => van.registration)).size).toBe(VAN_COUNT);
    expect(plan.shifts).toHaveLength(VAN_COUNT * days);
    const planned = new Set(plan.jobs.map((job) => job.day));
    expect(planned.size).toBe(days);
    expect(planned.has(addDays(TODAY, -HISTORY_DAYS))).toBe(true);
    expect(planned.has(TOMORROW)).toBe(true);
    expect(plan.now).toEqual(NOW);
  });

  test("about 250 jobs today and tomorrow, most assigned with a stop time, the rest waiting", () => {
    for (const jobs of [todays, tomorrows]) {
      expect(jobs.length).toBeGreaterThanOrEqual(240);
      expect(jobs.length).toBeLessThanOrEqual(260);
      const assigned = jobs.filter((job) => job.status === "assigned");
      expect(assigned.length / jobs.length).toBeGreaterThan(0.75);
      expect(jobs.some((job) => job.status === "created")).toBe(true);
      for (const job of jobs) expect(["assigned", "created", "cancelled"]).toContain(job.status);
    }
  });

  test("every past job is finished, and about 6% of those that reached the door failed", () => {
    for (const job of past) expect(["delivered", "failed", "cancelled"]).toContain(job.status);
    const failed = past.filter((job) => job.status === "failed").length;
    const delivered = past.filter((job) => job.status === "delivered").length;
    const rate = failed / (failed + delivered);
    expect(rate).toBeGreaterThan(0.05);
    expect(rate).toBeLessThan(0.07);
  });

  test("past outcomes, reasons and proof are the core's, keyed on the reference", () => {
    for (const job of past) {
      if (job.status === "cancelled") continue;
      const { outcome } = stopDraw(SEED, job.reference, job.customerName);
      if (outcome.type === "fail") {
        expect(job.status).toBe("failed");
        expect(job.failureReason).toBe(outcome.reason);
      } else {
        expect(job.status).toBe("delivered");
        expect(job.podRecipientName).toBe(outcome.recipientName);
        expect(job.podSignature).toBe(outcome.signature);
      }
    }
  });

  test("past times are the core's: most stops on plan, slow vans and long stops late", () => {
    const finished = past.filter((job) => job.scheduledStopAt !== null);
    const lateness = finished.map((job) =>
      minutesBetween(job.scheduledStopAt ?? job.createdAt, lastEventAt(job)),
    );
    // A stop on plan ends a nominal stop after its planned time.
    const onPlan = lateness.filter((minutes) => minutes === NOMINAL_STOP_MINUTES).length;
    expect(onPlan / finished.length).toBeGreaterThan(0.6);
    expect(lateness.every((minutes) => minutes >= NOMINAL_STOP_MINUTES)).toBe(true);
    expect(lateness.some((minutes) => minutes > 60)).toBe(true);
  });

  test("references are unique", () => {
    expect(new Set(plan.jobs.map((job) => job.reference)).size).toBe(plan.jobs.length);
  });
});

describe("the seed's time", () => {
  // A past day whose last outcome falls after the next midnight: a late van.
  const late = past.find((job) => lastEventAt(job) > leedsMidnight(addDays(job.day, 1)));
  if (late === undefined) throw new Error("no van in the history runs past midnight");
  const morning = leedsMidnight(addDays(late.day, 1));
  const early = planSeed({ now: morning, routes, historyDays: 1 });
  const lateDay = (jobs: PlannedJob[]) => jobs.filter((job) => job.day === late.day);

  test("no event is later than the time the seed runs", () => {
    for (const [jobs, at] of [
      [early.jobs, morning],
      [plan.jobs, NOW],
    ] as const) {
      for (const job of jobs) {
        for (const event of job.events) expect(event.occurredAt <= at).toBe(true);
      }
    }
  });

  test("a late van from yesterday is left on the road, the rest of its day as the core ran it", () => {
    const later = planSeed({ now: new Date(morning.getTime() + DAY_MS), routes, historyDays: 2 });
    const finished = new Map(lateDay(later.jobs).map((job) => [job.reference, job]));
    const out = lateDay(early.jobs).filter((job) =>
      (["picked_up", "in_transit"] as JobStatus[]).includes(job.status),
    );
    expect(out.length).toBeGreaterThan(0);
    for (const job of lateDay(early.jobs)) {
      const whole = finished.get(job.reference);
      if (whole === undefined) throw new Error(`no ${job.reference} in the later plan`);
      // What happened by the seed's time is the start of the whole day's history.
      expect(whole.events.slice(0, job.events.length)).toEqual(job.events);
      if (job.events.length < whole.events.length) {
        expect(whole.events[job.events.length]?.occurredAt.getTime()).toBeGreaterThan(
          morning.getTime(),
        );
      }
      expect(job.podRecipientName !== null).toBe(job.status === "delivered");
    }
  });
});

describe("histories", () => {
  test("every history replays through the state machine to the job's status", () => {
    for (const job of plan.jobs) {
      const [created, ...moves] = job.events;
      expect(created?.type).toBe("create");
      let status: JobStatus = "created";
      for (const event of moves) {
        if (event.type === "create") throw new Error("a job is created once");
        const action =
          event.type === "fail"
            ? { type: event.type, reason: event.failureReason ?? "no_one_home" }
            : { type: event.type };
        const result = transition(status, action, event.actor);
        expect(result.ok).toBe(true);
        if (result.ok) status = result.status;
      }
      expect(status).toBe(job.status);
    }
  });

  test("events are in time order, with the system never assigning", () => {
    for (const job of plan.jobs) {
      const times = job.events.map((event) => event.occurredAt.getTime());
      expect(times).toEqual(times.toSorted((a, b) => a - b));
      expect(job.events[0]?.occurredAt).toEqual(job.createdAt);
      for (const event of job.events) {
        if (event.type === "assign" || event.type === "cancel")
          expect(event.actor).toBe("dispatcher");
        else expect(event.actor).toBe("system");
      }
    }
  });

  test("today's and tomorrow's jobs were created and assigned before today began", () => {
    const midnight = leedsMidnight(TODAY);
    for (const job of open) {
      for (const event of job.events) expect(event.occurredAt < midnight).toBe(true);
    }
  });
});

describe("the rows the schema checks", () => {
  test("a failed job has a reason, and only a delivered one has proof", () => {
    for (const job of plan.jobs) {
      expect(job.failureReason !== null).toBe(job.status === "failed");
      expect(job.podRecipientName !== null).toBe(job.status === "delivered");
      expect(job.podSignature !== null).toBe(job.status === "delivered");
    }
  });

  test("a job is on a van exactly when it is assigned or beyond", () => {
    for (const job of plan.jobs) {
      const onVan = !["created", "cancelled"].includes(job.status);
      expect(job.van !== null).toBe(onVan);
      expect(job.scheduledStopAt !== null).toBe(onVan);
    }
  });

  test("windows: Same-day is 2 hours, Standard half a shift, starting on the job's day", () => {
    for (const job of plan.jobs) {
      const length = minutesBetween(job.windowStartsAt, job.windowEndsAt);
      if (job.service === "same_day") expect(length).toBe(120);
      else expect(length).toBe(240);
      expect(leedsDay(job.windowStartsAt)).toBe(job.day);
    }
  });

  test("every stop falls in its window and its van's shift", () => {
    for (const job of plan.jobs) {
      if (job.scheduledStopAt === null || job.van === null) continue;
      const stop = job.scheduledStopAt;
      expect(stop >= job.windowStartsAt && stop <= job.windowEndsAt).toBe(true);
      const shift = plan.shifts.find((s) => s.van === job.van && s.day === job.day);
      if (shift === undefined) throw new Error("job without a shift");
      expect(stop > shift.startsAt && stop < shift.endsAt).toBe(true);
    }
  });

  test("each van's day ends with time to spare for jobs a dispatcher adds", () => {
    for (const shift of plan.shifts) {
      const stops = plan.jobs.flatMap((job) =>
        job.van === shift.van && job.day === shift.day && job.scheduledStopAt !== null
          ? [job.scheduledStopAt]
          : [],
      );
      expect(nextStopAt(shift, stops, shift.startsAt)).toBeDefined();
    }
  });

  test("shifts start on their day, at least one van is out at every hour", () => {
    for (const shift of plan.shifts) expect(leedsDay(shift.startsAt)).toBe(shift.day);
    const midnight = leedsMidnight(TODAY);
    const shifts = plan.shifts.filter((shift) => shift.day === TODAY);
    for (let hour = 0; hour < 24; hour += 1) {
      const at = new Date(midnight.getTime() + (hour * 60 + 30) * MINUTE);
      expect(shifts.some((shift) => shift.startsAt <= at && shift.endsAt > at)).toBe(true);
    }
  });

  test("addresses sit near the route, in LS postcodes", () => {
    const route = routes[0];
    if (route === undefined) throw new Error("no route");
    const samples = Array.from({ length: 200 }, (_, index) => pointAlong(route, index / 199));
    for (const job of todays) {
      const nearest = Math.min(...samples.map((point) => metresBetween(point, job.location)));
      expect(nearest).toBeLessThan(450);
      expect(job.postcode).toMatch(/^LS\d{1,2} \d[A-Z]{2}$/);
    }
  });
});
