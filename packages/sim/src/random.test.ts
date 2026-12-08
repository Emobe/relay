import { describe, expect, test } from "bun:test";
import { createRandom } from "./random.ts";

const draw = (key: string) => {
  const random = createRandom(key);
  return Array.from({ length: 5 }, () => random.next());
};

describe("createRandom", () => {
  test("the same key gives the same numbers, another key others", () => {
    expect(draw("a")).toEqual(draw("a"));
    expect(draw("a")).not.toEqual(draw("b"));
  });

  test("int stays in range, both ends included", () => {
    const random = createRandom("range");
    const seen = new Set(Array.from({ length: 500 }, () => random.int(1, 3)));
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  test("chance is roughly its probability", () => {
    const random = createRandom("chance");
    const hits = Array.from({ length: 10_000 }, () => random.chance(0.06)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(500);
    expect(hits).toBeLessThan(700);
  });
});
