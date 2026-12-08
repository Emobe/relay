import { describe, expect, test } from "bun:test";
import { FAILURE_REASONS } from "@relay/shared/jobs";
import { LONG_STOP_MINUTES, NOMINAL_STOP_MINUTES, stopDraw } from "./outcome.ts";
import { SEED } from "./random.ts";

const references = Array.from(
  { length: 20_000 },
  (_, index) => `NL-20261208-${String(index).padStart(5, "0")}`,
);
const draws = references.map((reference) => stopDraw(SEED, reference, "Rosa Varley"));

describe("stopDraw", () => {
  test("the same reference always ends the same way, another seed differently", () => {
    expect(references.map((reference) => stopDraw(SEED, reference, "Rosa Varley"))).toEqual(draws);
    expect(references.map((reference) => stopDraw("other", reference, "Rosa Varley"))).not.toEqual(
      draws,
    );
  });

  test("about 6% fail, each with one of the three reasons", () => {
    const failures = draws.flatMap(({ outcome }) => (outcome.type === "fail" ? [outcome] : []));
    expect(failures.length / draws.length).toBeGreaterThan(0.05);
    expect(failures.length / draws.length).toBeLessThan(0.07);
    const share = (reason: string) =>
      failures.filter((failure) => failure.reason === reason).length / failures.length;
    expect(new Set(failures.map((failure) => failure.reason))).toEqual(new Set(FAILURE_REASONS));
    expect(share("no_one_home")).toBeCloseTo(0.6, 1);
    expect(share("access_problem")).toBeCloseTo(0.25, 1);
    expect(share("refused")).toBeCloseTo(0.15, 1);
  });

  test("a delivery has a recipient, mostly the customer, and a signature", () => {
    const deliveries = draws.flatMap(({ outcome }) =>
      outcome.type === "deliver" ? [outcome] : [],
    );
    const byCustomer = deliveries.filter((delivery) => delivery.recipientName === "Rosa Varley");
    expect(byCustomer.length / deliveries.length).toBeCloseTo(0.7, 1);
    for (const delivery of deliveries) {
      expect(delivery.recipientName).toMatch(/^\S+ \S+$/);
      expect(delivery.signature).toMatch(/^M\d+ \d+( L\d+ \d+){5}$/);
    }
  });

  test("about 3% are long stops of 15 to 30 minutes, the rest take 3", () => {
    const long = draws.filter((draw) => draw.longStop);
    expect(long.length / draws.length).toBeGreaterThan(0.02);
    expect(long.length / draws.length).toBeLessThan(0.04);
    for (const draw of long) {
      expect(draw.dwellMinutes).toBeGreaterThanOrEqual(LONG_STOP_MINUTES.min);
      expect(draw.dwellMinutes).toBeLessThanOrEqual(LONG_STOP_MINUTES.max);
    }
    for (const draw of draws.filter((draw) => !draw.longStop)) {
      expect(draw.dwellMinutes).toBe(NOMINAL_STOP_MINUTES);
    }
  });
});
