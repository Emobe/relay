import type { JobService, JobStatus } from "@relay/shared/jobs";
import { fakeAddress, fakePeople, fakePerson } from "@relay/sim/fake";
import { createRandom, type Random, SEED } from "@relay/sim/random";
import { offsetBy, pointAlong, type Route } from "@relay/sim/routes";
import { type Move, type PlannedStop, stateAt, type StopState, vanDay } from "@relay/sim/van-day";
import type { LngLat } from "../schema/columns.ts";
import { buildHistory, type PlannedEvent, type Step } from "./history.ts";
import { addDays, leedsDay, leedsMidnight, minutesAfter } from "./leeds-time.ts";

// Everything the seed writes for one organisation, worked out from the time it
// runs, a fixed seed and the routes alone (PRODUCT.md, How the simulation
// works; ADR 0005, The seed). No database: the same input always gives the
// same plan. Past days come from the simulation core, run to the seed's time;
// today's and tomorrow's jobs are left assigned for the first advance. The
// seed never writes an event later than the time it runs. Ids and tracking
// tokens are not part of it; the database makes those.

export const HISTORY_DAYS = 90;
// Tomorrow is seeded too, so the map is not empty between Leeds midnight and
// the nightly reset.
export const DAYS_AHEAD = 1;
export const VAN_COUNT = 12;

// Shifts are staggered across the Leeds day so some vans are out whenever
// someone visits: the first starts at midnight and the last at 16:00, working
// until midnight. None runs past the day's end, so every window starts on its
// shift's day.
const SHIFT_MINUTES = 8 * 60;
const LAST_SHIFT_STARTS = 16 * 60;
// Loading at the depot (where every job is picked up) and the drive back.
const LOADING_MINUTES = 45;
const RETURN_MINUTES = 30;
// Left free before the drive back, so a dispatcher can add jobs to a van: one
// added goes a gap after its last stop, and is refused once the drive back is
// due (ADR 0005, Scheduling).
export const SPARE_MINUTES = 90;
// A Standard window is the shift's first or second half.
const HALF_SHIFT_MINUTES = SHIFT_MINUTES / 2;

const JOBS_PER_DAY = { min: 240, max: 260 };
const SAME_DAY_SHARE = 0.2;
const CANCELLED_SHARE = 0.015;
// Today and tomorrow, most jobs are already assigned and the rest wait for a
// dispatcher.
const UNASSIGNED_SHARE = 0.13;
// How far a delivery address sits from its van's route, at most, in metres.
const SCATTER_METRES = 250;

export interface PlannedVan {
  driverName: string;
  registration: string;
}

export interface PlannedShift {
  van: number;
  day: string;
  startsAt: Date;
  endsAt: Date;
}

export interface PlannedJob {
  reference: string;
  customerName: string;
  address: string;
  postcode: string;
  location: LngLat;
  service: JobService;
  day: string;
  windowStartsAt: Date;
  windowEndsAt: Date;
  status: JobStatus;
  failureReason: PlannedEvent["failureReason"];
  // Index into vans: the van, and its driver, the job is on.
  van: number | null;
  scheduledStopAt: Date | null;
  podRecipientName: string | null;
  podSignature: string | null;
  createdAt: Date;
  events: PlannedEvent[];
}

export interface SeedPlan {
  // When the seed runs: the organisation's clock starts here, at speed 1.
  now: Date;
  depot: { name: string; address: string; postcode: string; location: LngLat };
  vans: PlannedVan[];
  shifts: PlannedShift[];
  jobs: PlannedJob[];
}

export interface PlanOptions {
  // When the seed runs. Today is its date in Leeds.
  now: Date;
  routes: readonly Route[];
  historyDays?: number;
  seed?: string;
}

// What becomes of a job by the time the seed runs: on a van today or
// tomorrow, waiting for a dispatcher, cancelled, or on a van on a past day,
// where the simulation core decides how it went.
type Fate = "assigned" | "unassigned" | "cancelled" | "driven";

function routeOf(routes: readonly Route[], van: number): Route {
  const route = routes[van % routes.length];
  if (route === undefined) throw new RangeError("the seed needs at least one route");
  return route;
}

function shiftsFor(day: string): PlannedShift[] {
  const midnight = leedsMidnight(day);
  return Array.from({ length: VAN_COUNT }, (_, van) => {
    const offset = Math.round((van * LAST_SHIFT_STARTS) / (VAN_COUNT - 1));
    const startsAt = minutesAfter(midnight, offset);
    return { van, day, startsAt, endsAt: minutesAfter(startsAt, SHIFT_MINUTES) };
  });
}

function fateOf(random: Random, open: boolean): Fate {
  if (random.chance(CANCELLED_SHARE)) return "cancelled";
  // Drawn on every day, so a day's jobs (customer, address, van) are the same
  // whether it is seeded as today, tomorrow or a past day.
  const waits = random.chance(UNASSIGNED_SHARE);
  if (!open) return "driven";
  return waits ? "unassigned" : "assigned";
}

const isOnVan = (fate: Fate) => fate === "assigned" || fate === "driven";

const QUARTER_HOUR = 15 * 60_000;
const floorToQuarter = (at: Date) =>
  new Date(Math.floor(at.getTime() / QUARTER_HOUR) * QUARTER_HOUR);

function windowFor(service: JobService, shift: PlannedShift, stopAt: Date, midnight: Date) {
  if (service === "same_day") {
    const earliest = floorToQuarter(minutesAfter(stopAt, -60));
    const startsAt = earliest < midnight ? midnight : earliest;
    return { windowStartsAt: startsAt, windowEndsAt: minutesAfter(startsAt, 120) };
  }
  const half = minutesAfter(shift.startsAt, HALF_SHIFT_MINUTES);
  return stopAt < half
    ? { windowStartsAt: shift.startsAt, windowEndsAt: half }
    : { windowStartsAt: half, windowEndsAt: shift.endsAt };
}

// The times a van's stops fall at: evenly spread between loading and the spare
// time at the end, in route order.
function stopTimes(shift: PlannedShift, count: number): Date[] {
  const span = SHIFT_MINUTES - LOADING_MINUTES - SPARE_MINUTES - RETURN_MINUTES;
  return Array.from({ length: count }, (_, index) =>
    minutesAfter(shift.startsAt, Math.round(LOADING_MINUTES + ((index + 0.5) * span) / count)),
  );
}

const referenceOf = (day: string, index: number) =>
  `NL-${day.replaceAll("-", "")}-${String(index + 1).padStart(4, "0")}`;

// The dispatcher's moves on a job: assigning it to its van, or cancelling it.
function dispatcherSteps(random: Random, fate: Fate, createdAt: Date, assignedAt: Date): Step[] {
  const assign: Step = { action: { type: "assign" }, actor: "dispatcher", at: assignedAt };
  switch (fate) {
    case "unassigned":
      return [];
    case "assigned":
    case "driven":
      return [assign];
    case "cancelled": {
      const before = random.chance(0.5) ? [assign] : [];
      const last = before.length > 0 ? assignedAt : createdAt;
      return [
        ...before,
        {
          action: { type: "cancel" },
          actor: "dispatcher",
          at: minutesAfter(last, random.int(1, 9)),
        },
      ];
    }
  }
}

const systemStep = (move: Move): Step => ({ action: move.action, actor: "system", at: move.at });

interface Draft {
  index: number;
  reference: string;
  van: number;
  fraction: number;
  fate: Fate;
  service: JobService;
  location: LngLat;
  customerName: string;
  address: string;
  postcode: string;
}

interface DayContext {
  seed: string;
  today: string;
  now: Date;
  routes: readonly Route[];
  vans: readonly PlannedVan[];
}

function planDay(day: string, { seed, today, now, routes, vans }: DayContext) {
  const random = createRandom(`${seed}:${day}`);
  // Today and tomorrow are left for the first advance; past days are driven.
  const open = day >= today;
  const midnight = leedsMidnight(day);
  // Orders arrive the evening before their day. Tomorrow's arrived before
  // today began, so none is created or assigned after the seed runs.
  const ordersBy = leedsMidnight(day > today ? today : day);
  const shifts = shiftsFor(day);
  const shiftOf = (van: number) => {
    const shift = shifts[van];
    if (shift === undefined) throw new RangeError(`no shift for van ${String(van)}`);
    return shift;
  };

  const drafts: Draft[] = Array.from(
    { length: random.int(JOBS_PER_DAY.min, JOBS_PER_DAY.max) },
    (_, index) => {
      const van = random.int(0, VAN_COUNT - 1);
      const fraction = random.next();
      const onRoute = pointAlong(routeOf(routes, van), fraction);
      const location = offsetBy(
        onRoute,
        random.int(-SCATTER_METRES, SCATTER_METRES),
        random.int(-SCATTER_METRES, SCATTER_METRES),
      );
      return {
        index,
        reference: referenceOf(day, index),
        van,
        fraction,
        fate: fateOf(random, open),
        service: random.chance(SAME_DAY_SHARE) ? "same_day" : "standard",
        location,
        customerName: fakePerson(random),
        ...fakeAddress(random, location),
      };
    },
  );

  // Each van's planned stops, in the order it reaches them along its route.
  const stopAt = new Map<number, Date>();
  for (const shift of shifts) {
    const onVan = drafts
      .filter((draft) => draft.van === shift.van && isOnVan(draft.fate))
      .sort((a, b) => a.fraction - b.fraction);
    stopTimes(shift, onVan.length).forEach((at, order) => {
      const draft = onVan[order];
      if (draft !== undefined) stopAt.set(draft.index, at);
    });
  }

  // When each job arrived and was assigned, and the dispatcher's moves on it.
  const orders = drafts.map((draft) => {
    const shift = shiftOf(draft.van);
    const stop = stopAt.get(draft.index);
    // A job not on a van still gets a window: around the time it would have
    // been reached.
    const windowAt =
      stop ??
      minutesAfter(shift.startsAt, random.int(LOADING_MINUTES, SHIFT_MINUTES - RETURN_MINUTES));
    const createdAt = minutesAfter(ordersBy, -random.int(60, 720));
    const assignedAt = minutesAfter(createdAt, random.int(5, 50));
    const steps = dispatcherSteps(random, draft.fate, createdAt, assignedAt);
    return { draft, shift, stop, windowAt, createdAt, assignedAt, steps };
  });

  // On a past day the core drives each van to the seed's time: normally the
  // whole day, but a late van from yesterday may still be out, and the first
  // advance finishes it the same way.
  const driven = new Map<string, StopState>();
  if (!open) {
    for (const shift of shifts) {
      const van = vans[shift.van];
      if (van === undefined) throw new RangeError(`no van ${String(shift.van)} in the plan`);
      const stops = orders.flatMap(({ draft, stop, assignedAt }): PlannedStop[] =>
        draft.van === shift.van && stop !== undefined
          ? [
              {
                reference: draft.reference,
                customerName: draft.customerName,
                location: draft.location,
                scheduledAt: stop,
                assignedAt,
              },
            ]
          : [],
      );
      const timeline = vanDay(
        { registration: van.registration, day, startsAt: shift.startsAt },
        stops,
        seed,
      );
      for (const state of stateAt(timeline, now)) driven.set(state.reference, state);
    }
  }

  const jobs = orders.map(({ draft, shift, stop, windowAt, createdAt, steps }): PlannedJob => {
    const state = driven.get(draft.reference);
    const history = buildHistory(createdAt, [...steps, ...(state?.due.map(systemStep) ?? [])]);
    const outcome = state?.outcome;
    const proof = history.status === "delivered" && outcome?.type === "deliver" ? outcome : null;
    return {
      reference: draft.reference,
      customerName: draft.customerName,
      address: draft.address,
      postcode: draft.postcode,
      location: draft.location,
      service: draft.service,
      day,
      ...windowFor(draft.service, shift, windowAt, midnight),
      status: history.status,
      failureReason: history.events.at(-1)?.failureReason ?? null,
      van: stop === undefined ? null : draft.van,
      scheduledStopAt: stop ?? null,
      podRecipientName: proof?.recipientName ?? null,
      podSignature: proof?.signature ?? null,
      createdAt,
      events: history.events,
    };
  });

  return { shifts, jobs };
}

// The whole plan: the fleet, then each day from the oldest past day to
// tomorrow.
export function planSeed({
  now,
  routes,
  historyDays = HISTORY_DAYS,
  seed = SEED,
}: PlanOptions): SeedPlan {
  const today = leedsDay(now);
  const fleet = createRandom(`${seed}:fleet`);
  // The depot is where the first route starts.
  const depotAt = pointAlong(routeOf(routes, 0), 0);
  const depot = {
    name: "Northline Couriers Depot",
    address: "Unit 3, Kestrelmoor Works, Leeds",
    postcode: fakeAddress(fleet, depotAt).postcode,
    location: depotAt,
  };
  const vans = fakePeople(fleet, VAN_COUNT).map((driverName, van) => ({
    driverName,
    registration: `NL-${String(van + 1).padStart(2, "0")}`,
  }));

  const context: DayContext = { seed, today, now, routes, vans };
  const shifts: PlannedShift[] = [];
  const jobs: PlannedJob[] = [];
  for (let offset = -historyDays; offset <= DAYS_AHEAD; offset += 1) {
    const day = planDay(addDays(today, offset), context);
    shifts.push(...day.shifts);
    jobs.push(...day.jobs);
  }
  return { now, depot, vans, shifts, jobs };
}
