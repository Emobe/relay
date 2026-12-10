import { LOADING_MINUTES, RETURN_MINUTES } from "./van-day.ts";

// Where a newly assigned job goes on a van's day (ADR 0005, Scheduling): at
// the end of its stops. No database and no clock.

const MINUTE = 60_000;
// The gap for a van with too few stops to have an average one.
export const DEFAULT_GAP_MINUTES = 20;

export interface ShiftTimes {
  startsAt: Date;
  endsAt: Date;
}

// The average time between a van's planned stops.
function averageGap(times: readonly number[]): number {
  if (times.length < 2) return DEFAULT_GAP_MINUTES * MINUTE;
  return (Math.max(...times) - Math.min(...times)) / (times.length - 1);
}

// The planned time for one more stop on the van: an average gap after its last
// planned stop, or after now if that is later, and never counted from before
// the van is loaded. Undefined when that leaves no time to drive back before
// the shift ends. planned is every stop on the van that day, in any order.
export function nextStopAt(
  shift: ShiftTimes,
  planned: readonly Date[],
  now: Date,
): Date | undefined {
  const times = planned.map((time) => time.getTime());
  const loadedAt = shift.startsAt.getTime() + LOADING_MINUTES * MINUTE;
  const from = Math.max(loadedAt, now.getTime(), ...times);
  // Rounded up to the minute, as every other planned stop is on one.
  const stopAt = Math.ceil((from + averageGap(times)) / MINUTE) * MINUTE;
  const lastCall = shift.endsAt.getTime() - RETURN_MINUTES * MINUTE;
  return stopAt > lastCall ? undefined : new Date(stopAt);
}
