import { describe, expect, test } from "bun:test";
import { NOMINAL_STOP_MINUTES, stopDraw } from "./outcome.ts";
import { positionAt } from "./position.ts";
import { SEED } from "./random.ts";
import {
  alongRoute,
  distanceAlong,
  loadRoutes,
  type LngLat,
  metresBetween,
  offsetBy,
  pointAlong,
  type Route,
} from "./routes.ts";
import { registration } from "./test-cases.ts";
import { LOADING_MINUTES, type PlannedStop, vanDay, type VanShift } from "./van-day.ts";

const MINUTE = 60_000;
const DAY = "2026-12-08";
const START = new Date("2026-12-08T08:00:00Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);

// From the depot 1 km east, then 1 km north.
const depot: LngLat = [-1.55, 53.8];
const corner = offsetBy(depot, 1000, 0);
const route: Route = [depot, corner, offsetBy(corner, 0, 1000)];

const onTime: VanShift = { registration: registration(false, DAY), day: DAY, startsAt: START };
const slow: VanShift = { registration: registration(true, DAY), day: DAY, startsAt: START };

// References whose stops take the nominal 3 minutes, so an on-time van keeps
// to its plan exactly and the tests can name each minute.
const references: string[] = [];
for (let index = 0; references.length < 20; index += 1) {
  const candidate = `P-${String(index).padStart(4, "0")}`;
  if (!stopDraw(SEED, candidate, "Dana Lumb").longStop) references.push(candidate);
}

function stop(index: number, location: LngLat, minute: number, assignedMinute = -600) {
  return {
    reference: references[index] ?? `missing-${String(index)}`,
    customerName: "Dana Lumb",
    location,
    scheduledAt: at(minute),
    assignedAt: at(assignedMinute),
  } satisfies PlannedStop;
}

// Loading ends at minute 45. The first stop is 500 m along the route, its
// address 40 m off it; the second is 500 m up the north leg (1500 m along).
const first = stop(0, offsetBy(depot, 500, 40), 72);
const second = stop(1, offsetBy(corner, 0, 500), 99);
const day = vanDay(onTime, [first, second]);
const metresAt = (minutes: number) =>
  distanceAlong(route, positionAt(route, day, at(minutes)).position);
const headingAt = (minutes: number, of = day) => positionAt(route, of, at(minutes)).heading;

describe("positionAt", () => {
  test("waits at the depot until it sets off, facing its first leg", () => {
    for (const minute of [-30, 0, LOADING_MINUTES]) {
      expect(metresBetween(positionAt(route, day, at(minute)).position, depot)).toBeLessThan(0.01);
      expect(headingAt(minute)).toBeCloseTo(90, 3);
    }
  });

  test("moves at a steady speed between stops, by time", () => {
    // 45 to 72 for the first 500 m; 75 to 99 for the next 1000 m.
    expect(metresAt(58.5)).toBeCloseTo(250, 0);
    expect(metresAt(81)).toBeCloseTo(750, 0);
    expect(metresAt(93)).toBeCloseTo(1250, 0);
  });

  test("faces the way it is driving, round the corner", () => {
    expect(headingAt(58.5)).toBeCloseTo(90, 3);
    expect(headingAt(93)).toBeCloseTo(0, 3);
  });

  test("dwells at the point on the route nearest the address", () => {
    const onRoute = alongRoute(route, 500).point;
    for (const minute of [72, 73.5, 72 + NOMINAL_STOP_MINUTES]) {
      expect(metresBetween(positionAt(route, day, at(minute)).position, onRoute)).toBeLessThan(1);
      expect(headingAt(minute)).toBeCloseTo(90, 3);
    }
  });

  test("drives back along the route after its last stop and stays at the depot", () => {
    // Leaves the second stop at 102 and is back 30 minutes later.
    expect(day.returnsAt).toEqual(at(132));
    expect(metresAt(107)).toBeCloseTo(1250, 0);
    expect(headingAt(107)).toBeCloseTo(180, 3);
    expect(metresAt(127)).toBeCloseTo(250, 0);
    expect(headingAt(127)).toBeCloseTo(270, 3);
    for (const minute of [132, 600]) {
      expect(metresBetween(positionAt(route, day, at(minute)).position, depot)).toBeLessThan(0.01);
      expect(headingAt(minute)).toBeCloseTo(270, 3);
    }
  });

  test("goes back along the route for a stop behind it", () => {
    const back = vanDay(onTime, [stop(0, offsetBy(corner, 0, 500), 72), stop(1, depot, 99)]);
    const half = (minutes: number) => positionAt(route, back, at(minutes));
    expect(distanceAlong(route, half(81).position)).toBeCloseTo(1125, 0);
    expect(half(81).heading).toBeCloseTo(180, 3);
    expect(distanceAlong(route, half(93).position)).toBeCloseTo(375, 0);
    expect(half(93).heading).toBeCloseTo(270, 3);
  });

  test("waits at its last stop for a job assigned later", () => {
    const later = vanDay(onTime, [first, stop(1, offsetBy(corner, 0, 500), 300, 280)]);
    const onRoute = alongRoute(route, 500).point;
    expect(metresBetween(positionAt(route, later, at(200)).position, onRoute)).toBeLessThan(1);
    expect(metresBetween(positionAt(route, later, at(280)).position, onRoute)).toBeLessThan(1);
    expect(distanceAlong(route, positionAt(route, later, at(290)).position)).toBeCloseTo(1000, 0);
  });

  test("a van with no stops stays at the depot", () => {
    const idle = vanDay(onTime, []);
    for (const minute of [0, 100, 600]) {
      const { position, heading } = positionAt(route, idle, at(minute));
      expect(metresBetween(position, depot)).toBeLessThan(0.01);
      expect(heading).toBeCloseTo(90, 3);
    }
  });

  test("a slow van follows its own timeline, behind the plan", () => {
    const stops = [first, second];
    const late = vanDay(slow, stops);
    expect(late.pace).toBeGreaterThan(1);
    for (const timeline of late.stops) {
      const there = positionAt(route, late, timeline.arrivesAt).position;
      expect(
        metresBetween(there, alongRoute(route, distanceAlong(route, timeline.location)).point),
      ).toBeLessThan(1);
    }
    expect(distanceAlong(route, positionAt(route, late, at(72)).position)).toBeLessThan(500);
    expect(positionAt(route, vanDay(slow, [...stops].reverse()), at(90))).toEqual(
      positionAt(route, late, at(90)),
    );
  });

  test("on the saved route, a seed-like day stays on the route all day", async () => {
    const [saved] = await loadRoutes();
    if (saved === undefined) throw new Error("no saved route");
    const count = 15;
    const stops = Array.from({ length: count }, (_, index) =>
      stop(
        index,
        offsetBy(pointAlong(saved, (index + 0.5) / count), 60, -40),
        LOADING_MINUTES + Math.round(((index + 0.5) * 405) / count),
      ),
    );
    for (const shift of [onTime, slow]) {
      const timeline = vanDay(shift, stops);
      const end = timeline.returnsAt.getTime() + 10 * MINUTE;
      for (let time = START.getTime(); time <= end; time += MINUTE) {
        const { position, heading } = positionAt(saved, timeline, new Date(time));
        const onRoute = alongRoute(saved, distanceAlong(saved, position)).point;
        expect(metresBetween(position, onRoute)).toBeLessThan(1);
        expect(heading).toBeGreaterThanOrEqual(0);
        expect(heading).toBeLessThan(360);
      }
    }
  });
});
