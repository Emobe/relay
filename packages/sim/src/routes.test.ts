import { describe, expect, test } from "bun:test";
import {
  loadRoutes,
  metresBetween,
  offsetBy,
  parseRoutes,
  pointAlong,
  type Route,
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
