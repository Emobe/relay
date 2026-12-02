import { describe, expect, test } from "bun:test";
import { type JobStatus, transition } from "@relay/shared/jobs";
import { loadRoutes, metresBetween, pointAlong } from "@relay/sim/routes";
import { addDays, leedsDay, leedsMidnight } from "./leeds-time.ts";
import { HISTORY_DAYS, type PlannedJob, planSeed, VAN_COUNT } from "./plan.ts";

const TODAY = "2026-12-02";
const routes = await loadRoutes();
const plan = planSeed({ today: TODAY, routes });
const todays = plan.jobs.filter((job) => job.day === TODAY);
const past = plan.jobs.filter((job) => job.day !== TODAY);
const MINUTE = 60_000;
const minutesBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / MINUTE;

describe("planSeed", () => {
  test("the same day gives the same plan, another day another", () => {
    expect(planSeed({ today: TODAY, routes })).toEqual(plan);
    expect(planSeed({ today: addDays(TODAY, 1), routes, historyDays: 0 }).jobs).not.toEqual(todays);
  });

  test("a past day is the same whichever day the seed runs", () => {
    const tomorrow = planSeed({ today: addDays(TODAY, 1), routes });
    const yesterday = addDays(TODAY, -1);
    const pick = (jobs: PlannedJob[]) => jobs.filter((job) => job.day === yesterday);
    expect(pick(tomorrow.jobs)).toEqual(pick(plan.jobs));
  });

  test("one depot, 12 drivers and vans, a shift each for today and 90 days back", () => {
    expect(plan.vans).toHaveLength(VAN_COUNT);
    expect(new Set(plan.vans.map((van) => van.driverName)).size).toBe(VAN_COUNT);
    expect(new Set(plan.vans.map((van) => van.registration)).size).toBe(VAN_COUNT);
    expect(plan.shifts).toHaveLength(VAN_COUNT * (HISTORY_DAYS + 1));
    const days = new Set(plan.jobs.map((job) => job.day));
    expect(days.size).toBe(HISTORY_DAYS + 1);
    expect(days.has(addDays(TODAY, -HISTORY_DAYS))).toBe(true);
  });

  test("about 250 jobs today, most assigned with a stop time, the rest waiting", () => {
    expect(todays.length).toBeGreaterThanOrEqual(240);
    expect(todays.length).toBeLessThanOrEqual(260);
    const assigned = todays.filter((job) => job.status === "assigned");
    expect(assigned.length / todays.length).toBeGreaterThan(0.75);
    expect(todays.some((job) => job.status === "created")).toBe(true);
    for (const job of todays) expect(["assigned", "created", "cancelled"]).toContain(job.status);
  });

  test("every past job is finished, and about 6% of those that reached the door failed", () => {
    for (const job of past) expect(["delivered", "failed", "cancelled"]).toContain(job.status);
    const failed = past.filter((job) => job.status === "failed").length;
    const delivered = past.filter((job) => job.status === "delivered").length;
    const rate = failed / (failed + delivered);
    expect(rate).toBeGreaterThan(0.05);
    expect(rate).toBeLessThan(0.07);
  });

  test("references are unique", () => {
    expect(new Set(plan.jobs.map((job) => job.reference)).size).toBe(plan.jobs.length);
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

  test("today's jobs were created and assigned before the day began", () => {
    const midnight = leedsMidnight(TODAY);
    for (const job of todays) {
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
