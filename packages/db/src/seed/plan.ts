import type { FailureReason, JobService, JobStatus } from "@relay/shared/jobs";
import { offsetBy, pointAlong, type Route } from "@relay/sim/routes";
import type { LngLat } from "../schema/columns.ts";
import { fakeAddress, fakePeople, fakePerson, fakeSignature } from "./fake.ts";
import { buildHistory, type PlannedEvent, type Step } from "./history.ts";
import { addDays, leedsMidnight, minutesAfter } from "./leeds-time.ts";
import { createRandom, type Random } from "./random.ts";

// Everything the seed writes for one organisation, worked out from the day,
// a fixed seed and the routes alone (PRODUCT.md, How the simulation works). No
// database, no clock: the same input always gives the same plan. Ids and
// tracking tokens are not part of it; the database makes those.

// Public on purpose: it only makes fake data reproducible.
export const SEED = "northline-couriers";
export const HISTORY_DAYS = 90;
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
// A Standard window is the shift's first or second half.
const HALF_SHIFT_MINUTES = SHIFT_MINUTES / 2;

const JOBS_PER_DAY = { min: 240, max: 260 };
const SAME_DAY_SHARE = 0.2;
// Of the jobs that reach the door, about 6% fail (PRODUCT.md).
const FAILURE_RATE = 0.06;
const CANCELLED_SHARE = 0.015;
// Today, most jobs are already assigned and the rest wait for a dispatcher.
const UNASSIGNED_TODAY_SHARE = 0.13;
// How far a delivery address sits from its van's route, at most, in metres.
const SCATTER_METRES = 250;

const FAILURE_WEIGHTS: readonly [FailureReason, number][] = [
  ["no_one_home", 0.6],
  ["access_problem", 0.25],
  ["refused", 0.15],
];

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
  failureReason: FailureReason | null;
  // Index into vans: the van, and its driver, the job is on.
  van: number | null;
  scheduledStopAt: Date | null;
  podRecipientName: string | null;
  podSignature: string | null;
  createdAt: Date;
  events: PlannedEvent[];
}

export interface SeedPlan {
  depot: { name: string; address: string; postcode: string; location: LngLat };
  vans: PlannedVan[];
  shifts: PlannedShift[];
  jobs: PlannedJob[];
}

export interface PlanOptions {
  // The working day in progress, as a Leeds date.
  today: string;
  routes: readonly Route[];
  historyDays?: number;
  seed?: string;
}

// What becomes of a job by the end of the seed: on a van today, waiting for a
// dispatcher today, cancelled, or delivered or failed on a past day.
type Fate = "assigned" | "unassigned" | "cancelled" | "delivered" | "failed";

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

function fateOf(random: Random, isToday: boolean): Fate {
  if (random.chance(CANCELLED_SHARE)) return "cancelled";
  if (isToday) return random.chance(UNASSIGNED_TODAY_SHARE) ? "unassigned" : "assigned";
  return random.chance(FAILURE_RATE) ? "failed" : "delivered";
}

function failureReason(random: Random): FailureReason {
  let roll = random.next();
  for (const [reason, weight] of FAILURE_WEIGHTS) {
    roll -= weight;
    if (roll < 0) return reason;
  }
  return "no_one_home";
}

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

// The times a van's stops fall at: evenly spread between loading and the
// drive back, in route order.
function stopTimes(shift: PlannedShift, count: number): Date[] {
  const span = SHIFT_MINUTES - LOADING_MINUTES - RETURN_MINUTES;
  return Array.from({ length: count }, (_, index) =>
    minutesAfter(shift.startsAt, Math.round(LOADING_MINUTES + ((index + 0.5) * span) / count)),
  );
}

interface Draft {
  index: number;
  van: number;
  fraction: number;
  fate: Fate;
  service: JobService;
  location: LngLat;
  customerName: string;
  address: string;
  postcode: string;
}

function planDay(seed: string, day: string, isToday: boolean, routes: readonly Route[]) {
  const random = createRandom(`${seed}:${day}`);
  const midnight = leedsMidnight(day);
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
        van,
        fraction,
        fate: fateOf(random, isToday),
        service: random.chance(SAME_DAY_SHARE) ? "same_day" : "standard",
        location,
        customerName: fakePerson(random),
        ...fakeAddress(random, location),
      };
    },
  );

  // Each van's stops in the order it reaches them along its route, and when
  // it set off towards each one: from the depot after loading, or from the
  // stop before.
  const stops = new Map<number, { at: Date; setOffAt: Date }>();
  for (let van = 0; van < VAN_COUNT; van += 1) {
    const shift = shiftOf(van);
    const onVan = drafts
      .filter((draft) => draft.van === van && isOnVan(draft.fate))
      .sort((a, b) => a.fraction - b.fraction);
    let setOffAt = minutesAfter(shift.startsAt, LOADING_MINUTES);
    stopTimes(shift, onVan.length).forEach((at, order) => {
      const draft = onVan[order];
      if (draft === undefined) return;
      stops.set(draft.index, { at, setOffAt });
      setOffAt = at;
    });
  }

  const jobs = drafts.map((draft): PlannedJob => {
    const shift = shiftOf(draft.van);
    const stop = stops.get(draft.index);
    // A job not on a van still gets a window: around the time it would have
    // been reached.
    const windowAt =
      stop?.at ??
      minutesAfter(shift.startsAt, random.int(LOADING_MINUTES, SHIFT_MINUTES - RETURN_MINUTES));
    const createdAt = minutesAfter(midnight, -random.int(60, 720));
    const steps = stepsFor(random, draft.fate, {
      createdAt,
      assignedAt: minutesAfter(createdAt, random.int(5, 50)),
      shiftStartsAt: shift.startsAt,
      setOffAt: stop?.setOffAt ?? shift.startsAt,
      stopAt: windowAt,
    });
    const history = buildHistory(createdAt, steps);
    const delivered = history.status === "delivered";
    const recipient = random.chance(0.7) ? draft.customerName : fakePerson(random);
    return {
      reference: `NL-${day.replaceAll("-", "")}-${String(draft.index + 1).padStart(4, "0")}`,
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
      scheduledStopAt: stop?.at ?? null,
      podRecipientName: delivered ? recipient : null,
      podSignature: delivered ? fakeSignature(random) : null,
      createdAt,
      events: history.events,
    };
  });

  return { shifts, jobs };
}

function isOnVan(fate: Fate): boolean {
  return fate === "assigned" || fate === "delivered" || fate === "failed";
}

interface Times {
  createdAt: Date;
  assignedAt: Date;
  shiftStartsAt: Date;
  setOffAt: Date;
  stopAt: Date;
}

// The moves that take a job to its fate. Assigning and cancelling are the
// dispatcher's; everything after pickup is the simulation's, as "system".
function stepsFor(random: Random, fate: Fate, times: Times): Step[] {
  const assign: Step = { action: { type: "assign" }, actor: "dispatcher", at: times.assignedAt };
  switch (fate) {
    case "unassigned":
      return [];
    case "assigned":
      return [assign];
    case "cancelled": {
      const before = random.chance(0.5) ? [assign] : [];
      const last = before.length > 0 ? times.assignedAt : times.createdAt;
      return [
        ...before,
        {
          action: { type: "cancel" },
          actor: "dispatcher",
          at: minutesAfter(last, random.int(1, 9)),
        },
      ];
    }
    case "delivered":
    case "failed":
      return [
        assign,
        { action: { type: "pick_up" }, actor: "system", at: times.shiftStartsAt },
        { action: { type: "start_delivery" }, actor: "system", at: times.setOffAt },
        {
          action:
            fate === "failed"
              ? { type: "fail", reason: failureReason(random) }
              : { type: "deliver" },
          actor: "system",
          at: times.stopAt,
        },
      ];
  }
}

// The whole plan: the fleet, then each day from the oldest past day to today.
export function planSeed({
  today,
  routes,
  historyDays = HISTORY_DAYS,
  seed = SEED,
}: PlanOptions): SeedPlan {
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

  const shifts: PlannedShift[] = [];
  const jobs: PlannedJob[] = [];
  for (let back = historyDays; back >= 0; back -= 1) {
    const day = planDay(seed, addDays(today, -back), back === 0, routes);
    shifts.push(...day.shifts);
    jobs.push(...day.jobs);
  }
  return { depot, vans, shifts, jobs };
}
