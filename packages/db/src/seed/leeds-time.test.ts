import { describe, expect, test } from "bun:test";
import { addDays, leedsDay, leedsMidnight } from "./leeds-time.ts";

describe("Leeds time", () => {
  test("midnight is UTC midnight in winter and 23:00 UTC the day before in summer", () => {
    expect(leedsMidnight("2026-12-02").toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(leedsMidnight("2026-07-01").toISOString()).toBe("2026-06-30T23:00:00.000Z");
  });

  test("midnight on the days the clocks change", () => {
    // Forward on 29 March 2026 and back on 25 October 2026, at 01:00 UTC.
    expect(leedsMidnight("2026-03-29").toISOString()).toBe("2026-03-29T00:00:00.000Z");
    expect(leedsMidnight("2026-03-30").toISOString()).toBe("2026-03-29T23:00:00.000Z");
    expect(leedsMidnight("2026-10-25").toISOString()).toBe("2026-10-24T23:00:00.000Z");
    expect(leedsMidnight("2026-10-26").toISOString()).toBe("2026-10-26T00:00:00.000Z");
  });

  test("the Leeds date of an instant", () => {
    expect(leedsDay(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07-01");
    expect(leedsDay(new Date("2026-12-02T23:30:00Z"))).toBe("2026-12-02");
  });

  test("days move across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -90)).toBe("2025-12-01");
  });
});
