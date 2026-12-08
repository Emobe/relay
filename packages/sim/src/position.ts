import { alongRoute, distanceAlong, type LngLat, type Route } from "./routes.ts";
import type { VanDay } from "./van-day.ts";

// Where a van is, worked out from its route and its day's timeline alone
// (PRODUCT.md: a pure function of its route and the current time; ADR 0005,
// What it returns). The route starts at the depot. Each stop sits at the point
// on the route nearest its address. The van moves along the route between
// those points at a steady speed while it travels, waits where it is while it
// dwells or waits for a job, and after its last stop drives back along the
// route to the depot.

export interface VanPosition {
  position: LngLat;
  // Compass heading the van faces: degrees clockwise from north, 0 up to 360.
  heading: number;
}

// One stretch of the day: from one distance along the route to another,
// between two instants.
interface Drive {
  from: number;
  to: number;
  startsAt: number;
  endsAt: number;
}

function drivesOf(route: Route, day: VanDay): Drive[] {
  let from = 0;
  const drives = day.stops.map((stop): Drive => {
    const to = distanceAlong(route, stop.location);
    const drive = {
      from,
      to,
      startsAt: stop.setsOffAt.getTime(),
      endsAt: stop.arrivesAt.getTime(),
    };
    from = to;
    return drive;
  });
  const last = day.stops.at(-1);
  if (last !== undefined) {
    drives.push({
      from,
      to: 0,
      startsAt: last.departsAt.getTime(),
      endsAt: day.returnsAt.getTime(),
    });
  }
  return drives;
}

// The way the van faces at a distance along the route, going forwards or back.
function facing(route: Route, metres: number, forwards: boolean): number {
  const { heading } = alongRoute(route, metres);
  return forwards ? heading : (heading + 180) % 360;
}

export function positionAt(route: Route, day: VanDay, at: Date): VanPosition {
  const time = at.getTime();
  const drives = drivesOf(route, day);
  const firstMove = drives.find((drive) => drive.to !== drive.from);
  // Before it sets off, the van faces the way it will go.
  let heading = firstMove
    ? facing(route, firstMove.from, firstMove.to > firstMove.from)
    : alongRoute(route, 0).heading;
  let metres = 0;
  for (const drive of drives) {
    if (time < drive.startsAt) break;
    const span = drive.endsAt - drive.startsAt;
    const progress = span <= 0 ? 1 : Math.min((time - drive.startsAt) / span, 1);
    metres = drive.from + (drive.to - drive.from) * progress;
    if (drive.to !== drive.from) heading = facing(route, metres, drive.to > drive.from);
    if (time < drive.endsAt) break;
  }
  return { position: alongRoute(route, metres).point, heading };
}
