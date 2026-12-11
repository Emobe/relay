import { describe, expect, test } from "bun:test";
import { DEFAULT_GAP_MINUTES, nextStopAt } from "./schedule.ts";
import { LOADING_MINUTES, RETURN_MINUTES } from "./van-day.ts";

// An 8 hour shift, with times as minutes after it starts.
const START = new Date("2026-12-08T08:00:00Z");
const SHIFT_MINUTES = 480;
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const shift = { startsAt: START, endsAt: at(SHIFT_MINUTES) };
const BEFORE = at(-600);
const LAST_CALL = SHIFT_MINUTES - RETURN_MINUTES;

describe("nextStopAt", () => {
  test("goes an average gap after the van's last stop, in whatever order they come", () => {
    // Gaps of 10 and 30 minutes: 20 on average.
    expect(nextStopAt(shift, [at(140), at(100), at(110)], BEFORE)).toEqual(at(160));
  });

  test("goes an average gap after now, once the last stop has passed", () => {
    expect(nextStopAt(shift, [at(100), at(130)], at(200))).toEqual(at(230));
  });

  test("a van with no stops, or only one, has the default gap", () => {
    expect(nextStopAt(shift, [], at(200))).toEqual(at(200 + DEFAULT_GAP_MINUTES));
    expect(nextStopAt(shift, [at(100)], BEFORE)).toEqual(at(100 + DEFAULT_GAP_MINUTES));
  });

  test("a van with no stops whose shift has not started gets one after it is loaded", () => {
    expect(nextStopAt(shift, [], BEFORE)).toEqual(at(LOADING_MINUTES + DEFAULT_GAP_MINUTES));
  });

  test("rounds up to the minute", () => {
    const now = new Date(at(200).getTime() + 1);
    expect(nextStopAt(shift, [], now)).toEqual(at(201 + DEFAULT_GAP_MINUTES));
  });

  test("leaves time to drive back before the shift ends", () => {
    const last = LAST_CALL - DEFAULT_GAP_MINUTES;
    expect(nextStopAt(shift, [at(last)], BEFORE)).toEqual(at(LAST_CALL));
    expect(nextStopAt(shift, [at(last + 1)], BEFORE)).toBeUndefined();
  });

  test("there is no time left once the shift is ending or over", () => {
    expect(nextStopAt(shift, [at(100)], at(LAST_CALL))).toBeUndefined();
    expect(nextStopAt(shift, [], at(SHIFT_MINUTES + 60))).toBeUndefined();
  });
});
