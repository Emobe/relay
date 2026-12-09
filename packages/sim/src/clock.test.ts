import { describe, expect, test } from "bun:test";
import { simulatedAt } from "./clock.ts";

const anchorSimAt = new Date("2026-12-08T09:00:00Z");
const anchorWallAt = new Date("2026-12-08T12:00:00Z");
const minutesAfter = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);

describe("simulatedAt", () => {
  test("at speed 1 the clock keeps pace with the wall", () => {
    const clock = { anchorSimAt, anchorWallAt, speed: 1 };
    expect(simulatedAt(clock, anchorWallAt)).toEqual(anchorSimAt);
    expect(simulatedAt(clock, minutesAfter(anchorWallAt, 7))).toEqual(minutesAfter(anchorSimAt, 7));
  });

  test("at speed 10 a wall minute is ten simulated minutes", () => {
    const clock = { anchorSimAt, anchorWallAt, speed: 10 };
    expect(simulatedAt(clock, minutesAfter(anchorWallAt, 3))).toEqual(
      minutesAfter(anchorSimAt, 30),
    );
  });

  test("anchored at the wall clock at speed 1, simulated time is wall time", () => {
    const clock = { anchorSimAt: anchorWallAt, anchorWallAt, speed: 1 };
    const later = minutesAfter(anchorWallAt, 90);
    expect(simulatedAt(clock, later)).toEqual(later);
  });
});
