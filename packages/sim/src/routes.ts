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

// The point a fraction (0 to 1) of the way along the route by distance.
export function pointAlong(route: Route, fraction: number): LngLat {
  const first = route[0];
  if (first === undefined) throw new RangeError("a route needs at least one point");
  const legs = route.slice(1).map((to, index) => {
    const from = route[index] ?? first;
    return { from, to, metres: metresBetween(from, to) };
  });
  let remaining =
    Math.min(Math.max(fraction, 0), 1) * legs.reduce((sum, leg) => sum + leg.metres, 0);
  for (const leg of legs) {
    if (remaining <= leg.metres && leg.metres > 0) {
      const t = remaining / leg.metres;
      return [
        leg.from[0] + (leg.to[0] - leg.from[0]) * t,
        leg.from[1] + (leg.to[1] - leg.from[1]) * t,
      ];
    }
    remaining -= leg.metres;
  }
  return route.at(-1) ?? first;
}

// A point moved by the given metres east and north.
export function offsetBy([lng, lat]: LngLat, east: number, north: number): LngLat {
  const lngPerMetre = 1 / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
  return [lng + east * lngPerMetre, lat + north / METRES_PER_DEGREE];
}
