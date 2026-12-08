import { describe, expect, test } from "bun:test";
import { LONG_STOP_MINUTES, NOMINAL_STOP_MINUTES, stopDraw } from "./outcome.ts";
import { SEED } from "./random.ts";
import { registration } from "./test-cases.ts";
import {
  LOADING_MINUTES,
  type PlannedStop,
  RETURN_MINUTES,
  SLOW_PACE,
  stateAt,
  vanDay,
  vanPace,
  type VanShift,
} from "./van-day.ts";

const MINUTE = 60_000;
const DAY = "2026-12-08";
const START = new Date("2026-12-08T08:00:00Z");
const LOADED = new Date(START.getTime() + LOADING_MINUTES * MINUTE);
const at = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);
const lateBy = (actual: Date, planned: Date) => (actual.getTime() - planned.getTime()) / MINUTE;

// References picked by what the seed makes of them, so the tests name the case
// they need rather than a magic value.
function references(count: number, isLong: (reference: string) => boolean): string[] {
  const found: string[] = [];
  for (let index = 0; found.length < count; index += 1) {
    const candidate = `T-${String(index).padStart(4, "0")}`;
    if (isLong(candidate)) found.push(candidate);
  }
  return found;
}
const isLongStop = (reference: string) => stopDraw(SEED, reference, "Dana Lumb").longStop;
const nominal = (count: number) => references(count, (reference) => !isLongStop(reference));
const [LONG] = references(1, isLongStop);

const onTime: VanShift = { registration: registration(false, DAY), day: DAY, startsAt: START };
const slow: VanShift = { registration: registration(true, DAY), day: DAY, startsAt: START };

// Stops at these minutes after the shift start, assigned the evening before.
function stopsAt(minutes: readonly number[], refs = nominal(minutes.length)): PlannedStop[] {
  return minutes.map((minute, index) => ({
    reference: refs[index] ?? `missing-${String(index)}`,
    customerName: "Dana Lumb",
    location: [-1.55, 53.8],
    scheduledAt: at(minute),
    assignedAt: at(-600),
  }));
}
// A tight plan: 27 minutes apart, 24 of driving and the nominal 3 at the stop.
const tight = Array.from({ length: 15 }, (_, index) => LOADING_MINUTES + 27 * (index + 1));

describe("vanDay", () => {
  test("an on-time van with nominal stops keeps to its plan to the minute", () => {
    const { pace, stops } = vanDay(onTime, stopsAt(tight));
    expect(pace).toBe(1);
    for (const stop of stops) {
      expect(stop.arrivesAt).toEqual(stop.plannedAt);
      expect(lateBy(stop.departsAt, stop.plannedAt)).toBe(NOMINAL_STOP_MINUTES);
    }
  });

  test("the same input gives the same day, whatever order the stops come in", () => {
    const stops = stopsAt(tight);
    expect(vanDay(slow, [...stops].reverse())).toEqual(vanDay(slow, stops));
    expect(vanDay(slow, stops)).toEqual(vanDay(slow, stops));
  });

  test("a slow van runs late, and the lateness carries forward", () => {
    const { pace, stops } = vanDay(slow, stopsAt(tight));
    expect(pace).toBeGreaterThanOrEqual(SLOW_PACE.min);
    expect(pace).toBeLessThanOrEqual(SLOW_PACE.max);
    const lateness = stops.map((stop) => lateBy(stop.arrivesAt, stop.plannedAt));
    expect(lateness[0]).toBeGreaterThan(0);
    lateness.slice(1).forEach((minutes, index) => {
      expect(minutes).toBeGreaterThan(lateness[index] ?? Infinity);
    });
  });

  test("waiting for a job assigned later absorbs the lateness before it", () => {
    // A long stop makes the van late; the next job is assigned well after it
    // leaves, so the van waits and sets off on plan.
    const [long, next] = stopsAt([72, 300], [LONG ?? "missing", ...nominal(1)]);
    if (long === undefined || next === undefined) throw new Error("two stops expected");
    const { stops } = vanDay(onTime, [long, { ...next, assignedAt: at(280) }]);
    expect(lateBy(stops[0]?.departsAt ?? START, at(72))).toBeGreaterThan(NOMINAL_STOP_MINUTES);
    expect(stops[1]?.arrivesAt).toEqual(at(300));
  });

  test("a long stop holds the van up for the stops after it, not before", () => {
    const refs = nominal(4);
    refs.splice(2, 0, LONG ?? "missing");
    const { stops } = vanDay(onTime, stopsAt(tight.slice(0, 5), refs));
    const long = stops[2];
    const dwell = long === undefined ? 0 : lateBy(long.departsAt, long.arrivesAt);
    expect(long?.longStop).toBe(true);
    expect(dwell).toBeGreaterThanOrEqual(LONG_STOP_MINUTES.min);
    expect(dwell).toBeLessThanOrEqual(LONG_STOP_MINUTES.max);
    expect(stops.slice(0, 3).map((stop) => lateBy(stop.arrivesAt, stop.plannedAt))).toEqual([
      0, 0, 0,
    ]);
    const behind = dwell - NOMINAL_STOP_MINUTES;
    expect(stops.slice(3).map((stop) => lateBy(stop.arrivesAt, stop.plannedAt))).toEqual([
      behind,
      behind,
    ]);
  });

  test("adding a stop at the end never moves the ones before it", () => {
    const stops = stopsAt(tight);
    const before = vanDay(slow, stops.slice(0, 10)).stops;
    expect(vanDay(slow, stops).stops.slice(0, 10)).toEqual(before);
  });

  test("a job assigned mid-shift is picked up when assigned and driven from there", () => {
    const [earlier, added] = stopsAt([72, 300]);
    if (earlier === undefined || added === undefined) throw new Error("two stops expected");
    const assigned = { ...added, assignedAt: at(280) };
    const { stops } = vanDay(onTime, [earlier, assigned]);
    const last = stops[1];
    if (last === undefined) throw new Error("two stops expected");
    expect(last.moves.map((move) => [move.action.type, move.at])).toEqual([
      ["pick_up", at(280)],
      ["start_delivery", at(280)],
      [last.outcome.type, at(300 + NOMINAL_STOP_MINUTES)],
    ]);
    expect(last.arrivesAt).toEqual(at(300));
  });

  test("each stop sets off when its start of delivery is due", () => {
    for (const stop of vanDay(slow, stopsAt(tight)).stops) {
      expect(stop.moves[1]?.at).toEqual(stop.setsOffAt);
      expect(stop.setsOffAt.getTime()).toBeLessThan(stop.arrivesAt.getTime());
    }
  });

  test("the van drives back after its last stop, at its pace", () => {
    for (const shift of [onTime, slow]) {
      const { pace, stops, returnsAt } = vanDay(shift, stopsAt(tight));
      const lastDeparture = stops.at(-1)?.departsAt ?? START;
      expect(lateBy(returnsAt, lastDeparture)).toBeCloseTo(RETURN_MINUTES * pace, 3);
    }
    expect(vanDay(onTime, []).returnsAt).toEqual(LOADED);
  });

  test("about one van-day in six runs slow", () => {
    const paces = Array.from({ length: 6000 }, (_, index) =>
      vanPace(SEED, `NL-${String(index % 12)}`, `day-${String(Math.floor(index / 12))}`),
    );
    const slowShare = paces.filter((pace) => pace > 1).length / paces.length;
    expect(slowShare).toBeGreaterThan(0.14);
    expect(slowShare).toBeLessThan(0.19);
  });
});

describe("stateAt", () => {
  const day = vanDay(slow, stopsAt(tight));
  const lastDeparture = day.stops.at(-1)?.departsAt ?? START;
  const count = (states: ReturnType<typeof stateAt>, status: string) =>
    states.filter((state) => state.status === status).length;

  test("nothing moves before the shift starts", () => {
    const states = stateAt(day, at(-1));
    expect(count(states, "assigned")).toBe(tight.length);
    expect(states.every((state) => state.due.length === 0)).toBe(true);
  });

  test("every job is picked up at the shift start, the first goes in transit after loading", () => {
    expect(count(stateAt(day, START), "picked_up")).toBe(tight.length);
    const loaded = stateAt(day, LOADED);
    expect(loaded[0]?.status).toBe("in_transit");
    expect(count(loaded, "picked_up")).toBe(tight.length - 1);
  });

  test("exactly one job is in transit while the van is on the road", () => {
    for (let time = LOADED.getTime(); time < lastDeparture.getTime(); time += MINUTE) {
      expect(count(stateAt(day, new Date(time)), "in_transit")).toBe(1);
    }
  });

  test("a stop ends delivered or failed when the van leaves it, with its proof", () => {
    const states = stateAt(day, lastDeparture);
    for (const state of states) {
      expect(state.status).toBe(state.outcome.type === "fail" ? "failed" : "delivered");
      expect(state.due).toEqual(state.moves);
      expect(state.due.at(-1)?.at).toEqual(state.departsAt);
    }
    const first = day.stops[0];
    if (first === undefined) throw new Error("a stop expected");
    const justBefore = new Date(first.departsAt.getTime() - 1);
    expect(stateAt(day, justBefore)[0]?.status).toBe("in_transit");
  });

  test("the moves are due in order and are the simulation's own", () => {
    for (const stop of day.stops) {
      expect(stop.moves.map((move) => move.action.type).slice(0, 2)).toEqual([
        "pick_up",
        "start_delivery",
      ]);
      const times = stop.moves.map((move) => move.at.getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
  });
});
