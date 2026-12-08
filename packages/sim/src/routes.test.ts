import { describe, expect, test } from "bun:test";
import {
  alongRoute,
  bearing,
  distanceAlong,
  loadRoutes,
  metresBetween,
  offsetBy,
  parseRoutes,
  pointAlong,
  type Route,
  routeLength,
} from "./routes.ts";

// Two legs along the equator-ish line at Leeds' latitude: 0 to 1 km east, then
// 1 km north.
const start: [number, number] = [-1.55, 53.8];
const east = offsetBy(start, 1000, 0);
const north = offsetBy(east, 0, 1000);
const route: Route = [start, east, north];

describe("pointAlong", () => {
  test("the ends of the route are fraction 0 and 1", () => {
    expect(pointAlong(route, 0)).toEqual(start);
    expect(pointAlong(route, 1)).toEqual(north);
  });

  test("measures by distance, not by point count", () => {
    expect(metresBetween(pointAlong(route, 0.5), east)).toBeLessThan(1);
    expect(metresBetween(pointAlong(route, 0.25), start)).toBeCloseTo(500, 0);
    expect(metresBetween(pointAlong(route, 0.75), north)).toBeCloseTo(500, 0);
  });

  test("clamps fractions outside 0 to 1", () => {
    expect(pointAlong(route, -1)).toEqual(start);
    expect(pointAlong(route, 2)).toEqual(north);
  });
});

describe("bearing", () => {
  test("is degrees clockwise from north", () => {
    expect(bearing(start, offsetBy(start, 0, 100))).toBeCloseTo(0, 3);
    expect(bearing(start, offsetBy(start, 100, 0))).toBeCloseTo(90, 3);
    expect(bearing(start, offsetBy(start, 0, -100))).toBeCloseTo(180, 3);
    expect(bearing(start, offsetBy(start, -100, 0))).toBeCloseTo(270, 3);
    expect(bearing(start, offsetBy(start, -100, 100))).toBeCloseTo(315, 1);
  });
});

describe("alongRoute", () => {
  test("gives the point and the route's bearing that far along", () => {
    expect(routeLength(route)).toBeCloseTo(2000, 0);
    const onEast = alongRoute(route, 300);
    expect(metresBetween(onEast.point, offsetBy(start, 300, 0))).toBeLessThan(1);
    expect(onEast.heading).toBeCloseTo(90, 3);
    const onNorth = alongRoute(route, 1500);
    expect(metresBetween(onNorth.point, offsetBy(east, 0, 500))).toBeLessThan(1);
    expect(onNorth.heading).toBeCloseTo(0, 3);
  });

  test("clamps to the ends", () => {
    expect(alongRoute(route, -10)).toEqual({ point: start, heading: alongRoute(route, 0).heading });
    expect(alongRoute(route, 5000).point).toEqual(north);
  });

  test("pointAlong is alongRoute by fraction", () => {
    expect(pointAlong(route, 0.3)).toEqual(alongRoute(route, 0.3 * routeLength(route)).point);
  });
});

describe("distanceAlong", () => {
  test("finds the nearest point on the route, off it or on it", () => {
    expect(distanceAlong(route, start)).toBeCloseTo(0, 3);
    expect(distanceAlong(route, offsetBy(start, 300, 50))).toBeCloseTo(300, 0);
    expect(distanceAlong(route, offsetBy(east, 40, 500))).toBeCloseTo(1500, 0);
    expect(distanceAlong(route, offsetBy(north, 0, 300))).toBeCloseTo(2000, 0);
    expect(distanceAlong(route, offsetBy(start, -200, 0))).toBeCloseTo(0, 3);
  });

  test("is the inverse of alongRoute on the saved route", async () => {
    const [saved] = await loadRoutes();
    if (saved === undefined) throw new Error("no saved route");
    for (let metres = 0; metres <= routeLength(saved); metres += 97) {
      expect(distanceAlong(saved, alongRoute(saved, metres).point)).toBeCloseTo(metres, 0);
    }
  });
});

describe("offsetBy", () => {
  test("moves a point by metres", () => {
    expect(metresBetween(start, offsetBy(start, 300, 400))).toBeCloseTo(500, 0);
  });
});

describe("routes file", () => {
  test("the saved routes load, each a line in Leeds", async () => {
    const routes = await loadRoutes();
    expect(routes.length).toBeGreaterThanOrEqual(1);
    for (const line of routes) {
      expect(line.length).toBeGreaterThanOrEqual(2);
      for (const [lng, lat] of line) {
        expect(lng).toBeGreaterThan(-1.8);
        expect(lng).toBeLessThan(-1.3);
        expect(lat).toBeGreaterThan(53.7);
        expect(lat).toBeLessThan(53.95);
      }
    }
  });

  test("anything but a FeatureCollection of LineStrings is refused", () => {
    expect(() => parseRoutes({ type: "FeatureCollection", features: [] })).toThrow();
    expect(() =>
      parseRoutes({
        type: "FeatureCollection",
        features: [{ type: "Feature", geometry: { type: "Point", coordinates: start } }],
      }),
    ).toThrow();
  });
});
