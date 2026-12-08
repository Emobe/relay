import { z } from "zod";

// The vans' hand-drawn routes (PRODUCT.md, How the simulation works): lines
// around Leeds that roughly follow real streets, drawn on geojson.io and saved
// in data/routes.geojson. A van's position is a function of its route and the
// time, so nothing else stores where vans go.

// Longitude then latitude, in degrees (WGS 84), the order GeoJSON uses.
export type LngLat = [lng: number, lat: number];

export type Route = LngLat[];

const lngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

const routesFile = z.object({
  type: z.literal("FeatureCollection"),
  features: z
    .array(
      z.object({
        type: z.literal("Feature"),
        geometry: z.object({
          type: z.literal("LineString"),
          coordinates: z.array(lngLat).min(2),
        }),
      }),
    )
    .min(1),
});

export const ROUTES_FILE = new URL("../data/routes.geojson", import.meta.url);

// Every route in the file, in file order. Throws when the file is not a
// FeatureCollection of LineStrings.
export function parseRoutes(json: unknown): Route[] {
  return routesFile.parse(json).features.map((feature) => feature.geometry.coordinates);
}

export async function loadRoutes(file: URL = ROUTES_FILE): Promise<Route[]> {
  return parseRoutes(await Bun.file(file).json());
}

const METRES_PER_DEGREE = 111_320;

// Distance in metres between two nearby points. Flat-earth is close enough
// across a city.
export function metresBetween([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const x = (lng2 - lng1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot(x, lat2 - lat1) * METRES_PER_DEGREE;
}

interface Leg {
  from: LngLat;
  to: LngLat;
  metres: number;
}

function endsOf(route: Route): [first: LngLat, last: LngLat] {
  const [first, last] = [route[0], route.at(-1)];
  if (first === undefined || last === undefined) {
    throw new RangeError("a route needs at least one point");
  }
  return [first, last];
}

function legsOf(route: Route): Leg[] {
  const [first] = endsOf(route);
  return route.slice(1).map((to, index) => {
    const from = route[index] ?? first;
    return { from, to, metres: metresBetween(from, to) };
  });
}

// Compass bearing from one point to another: degrees clockwise from north,
// 0 up to 360, the way MapLibre's icon-rotate turns a marker.
export function bearing([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const east = (lng2 - lng1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const degrees = (Math.atan2(east, lat2 - lat1) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

// The route's length in metres.
export function routeLength(route: Route): number {
  return legsOf(route).reduce((sum, leg) => sum + leg.metres, 0);
}

export interface RoutePoint {
  point: LngLat;
  // The bearing of the route there, in the direction it was drawn.
  heading: number;
}

// The point the given metres along the route, clamped to its ends, and the
// route's bearing there. At a corner it takes the leg that ends there.
export function alongRoute(route: Route, metres: number): RoutePoint {
  const [, last] = endsOf(route);
  const legs = legsOf(route);
  const moving = legs.filter((leg) => leg.metres > 0);
  let heading = moving[0] === undefined ? 0 : bearing(moving[0].from, moving[0].to);
  let remaining = Math.max(metres, 0);
  for (const leg of legs) {
    if (leg.metres === 0) continue;
    heading = bearing(leg.from, leg.to);
    if (remaining <= leg.metres) {
      const t = remaining / leg.metres;
      return {
        point: [
          leg.from[0] + (leg.to[0] - leg.from[0]) * t,
          leg.from[1] + (leg.to[1] - leg.from[1]) * t,
        ],
        heading,
      };
    }
    remaining -= leg.metres;
  }
  return { point: last, heading };
}

// The point a fraction (0 to 1) of the way along the route by distance.
export function pointAlong(route: Route, fraction: number): LngLat {
  return alongRoute(route, Math.min(Math.max(fraction, 0), 1) * routeLength(route)).point;
}

// How far along the route, in metres, its nearest point to the given one is.
export function distanceAlong(route: Route, point: LngLat): number {
  let best = { metres: 0, away: Infinity };
  let travelled = 0;
  for (const leg of legsOf(route)) {
    // Project onto the leg in flat metres, clamped to its ends.
    const scale = Math.cos((leg.from[1] * Math.PI) / 180);
    const dx = (leg.to[0] - leg.from[0]) * scale;
    const dy = leg.to[1] - leg.from[1];
    const px = (point[0] - leg.from[0]) * scale;
    const py = point[1] - leg.from[1];
    const squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.min(Math.max((px * dx + py * dy) / squared, 0), 1);
    const onLeg: LngLat = [
      leg.from[0] + (leg.to[0] - leg.from[0]) * t,
      leg.from[1] + (leg.to[1] - leg.from[1]) * t,
    ];
    const away = metresBetween(onLeg, point);
    if (away < best.away) best = { metres: travelled + t * leg.metres, away };
    travelled += leg.metres;
  }
  return best.metres;
}

// A point moved by the given metres east and north.
export function offsetBy([lng, lat]: LngLat, east: number, north: number): LngLat {
  const lngPerMetre = 1 / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
  return [lng + east * lngPerMetre, lat + north / METRES_PER_DEGREE];
}
