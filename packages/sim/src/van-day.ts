import { type JobAction, type JobStatus, transition } from "@relay/shared/jobs";
import { NOMINAL_STOP_MINUTES, type Outcome, stopDraw } from "./outcome.ts";
import { createRandom, SEED } from "./random.ts";
import type { LngLat } from "./routes.ts";

// A van's day, worked out from its shift, its stops and the fixed seed alone
// (ADR 0005, The model). No database and no clock: the stored stop times are
// the plan, and this gives what actually happens. The caller passes every stop
// on the van that day, finished or not, because each stop's times depend on
// the ones before it.

const MINUTE = 60_000;
// Loading at the depot, where every job is picked up.
export const LOADING_MINUTES = 45;
// The drive back to the depot after the last stop, at the van's pace.
export const RETURN_MINUTES = 30;
// About one van-day in six runs slow, its legs taking longer.
export const SLOW_VAN_RATE = 1 / 6;
export const SLOW_PACE = { min: 1.25, max: 1.5 };

export interface VanShift {
  registration: string;
  // The shift's Leeds date, "YYYY-MM-DD".
  day: string;
  startsAt: Date;
}

export interface PlannedStop {
  reference: string;
  customerName: string;
  location: LngLat;
  scheduledAt: Date;
  assignedAt: Date;
}

// A move the simulation makes on a job, as "system", and when.
export interface Move {
  action: JobAction;
  at: Date;
}

export interface StopTimeline {
  reference: string;
  location: LngLat;
  plannedAt: Date;
  // When the van leaves the previous stop (or the depot) for this one.
  setsOffAt: Date;
  arrivesAt: Date;
  departsAt: Date;
  longStop: boolean;
  outcome: Outcome;
  // Pick up, start delivery, then deliver or fail, in time order.
  moves: Move[];
}

export interface VanDay {
  // How long the van's legs take against the plan: 1 on time, more when slow.
  pace: number;
  stops: StopTimeline[];
  // When the van is back at the depot after its last stop. A van with no
  // stops never leaves, so this is when it finished loading.
  returnsAt: Date;
}

export interface StopState extends StopTimeline {
  // Where the job should be by the given time, and the moves due by then.
  status: JobStatus;
  due: Move[];
}

export function vanPace(seed: string, registration: string, day: string): number {
  const random = createRandom(`${seed}:${registration}:${day}`);
  if (!random.chance(SLOW_VAN_RATE)) return 1;
  return SLOW_PACE.min + random.next() * (SLOW_PACE.max - SLOW_PACE.min);
}

const later = (a: number, b: number) => Math.max(a, b);

// Stops in planned order. Ties go by reference, so the input order never
// changes the result.
const byPlan = (a: PlannedStop, b: PlannedStop) =>
  a.scheduledAt.getTime() - b.scheduledAt.getTime() || a.reference.localeCompare(b.reference);

export function vanDay(shift: VanShift, stops: readonly PlannedStop[], seed = SEED): VanDay {
  const pace = vanPace(seed, shift.registration, shift.day);
  const loadedAt = shift.startsAt.getTime() + LOADING_MINUTES * MINUTE;
  // Where the van leaves from for the next stop, by plan and in fact.
  let plannedDeparture = loadedAt;
  let departure = loadedAt;

  const timeline = [...stops].sort(byPlan).map((stop): StopTimeline => {
    const draw = stopDraw(seed, stop.reference, stop.customerName);
    const plannedAt = stop.scheduledAt.getTime();
    // Picked up at the shift start, or when assigned if that was later. The
    // van cannot set off for a stop before its job is on board.
    const pickedUpAt = later(shift.startsAt.getTime(), stop.assignedAt.getTime());
    const plannedSetOff = later(plannedDeparture, pickedUpAt);
    const setOffAt = later(departure, pickedUpAt);
    // The planned leg, stretched by the van's pace. A van never arrives early,
    // so lateness carries forward and is absorbed only where the plan has slack.
    const leg = Math.max(0, plannedAt - plannedSetOff);
    const arrivesAt = later(plannedAt, Math.round(setOffAt + leg * pace));
    const departsAt = arrivesAt + draw.dwellMinutes * MINUTE;

    plannedDeparture = plannedAt + NOMINAL_STOP_MINUTES * MINUTE;
    departure = departsAt;
    const outcome: JobAction =
      draw.outcome.type === "fail"
        ? { type: "fail", reason: draw.outcome.reason }
        : { type: "deliver" };
    return {
      reference: stop.reference,
      location: stop.location,
      plannedAt: stop.scheduledAt,
      setsOffAt: new Date(setOffAt),
      arrivesAt: new Date(arrivesAt),
      departsAt: new Date(departsAt),
      longStop: draw.longStop,
      outcome: draw.outcome,
      moves: [
        { action: { type: "pick_up" }, at: new Date(pickedUpAt) },
        { action: { type: "start_delivery" }, at: new Date(setOffAt) },
        { action: outcome, at: new Date(departsAt) },
      ],
    };
  });

  const returnsAt =
    timeline.length === 0 ? loadedAt : Math.round(departure + RETURN_MINUTES * MINUTE * pace);
  return { pace, stops: timeline, returnsAt: new Date(returnsAt) };
}

// Each stop as it should be by the given time. Every due move goes through the
// shared state machine as "system" (invariant 4), from assigned.
export function stateAt(day: VanDay, at: Date): StopState[] {
  return day.stops.map((stop) => {
    const due = stop.moves.filter((move) => move.at <= at);
    let status: JobStatus = "assigned";
    for (const move of due) {
      const result = transition(status, move.action, "system");
      if (!result.ok) {
        throw new Error(
          `simulation move refused: ${move.action.type} from ${status} on ${stop.reference} (${result.code})`,
        );
      }
      status = result.status;
    }
    return { ...stop, status, due };
  });
}
