import { describe, expect, test } from "bun:test";
import { createLimiter } from "./rate-limit.ts";

function clock(start = 0) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("createLimiter", () => {
  test("allows max hits per window, then says how long to wait", () => {
    const time = clock();
    const limiter = createLimiter({ max: 3, windowMs: 10_000 }, time.now);
    expect([limiter.hit("a"), limiter.hit("a"), limiter.hit("a")]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    time.advance(2500);
    expect(limiter.hit("a")).toBe(8);
  });

  test("counts each key on its own", () => {
    const limiter = createLimiter({ max: 1, windowMs: 1000 }, clock().now);
    expect(limiter.hit("a")).toBeUndefined();
    expect(limiter.hit("b")).toBeUndefined();
    expect(limiter.hit("a")).toBe(1);
  });

  test("starts a fresh window once the old one ends", () => {
    const time = clock();
    const limiter = createLimiter({ max: 1, windowMs: 1000 }, time.now);
    limiter.hit("a");
    expect(limiter.hit("a")).toBe(1);
    time.advance(1000);
    expect(limiter.hit("a")).toBeUndefined();
  });

  test("forgets expired keys, so many one-off keys do not keep a window open", () => {
    const time = clock();
    const limiter = createLimiter({ max: 1, windowMs: 1000 }, time.now);
    for (let n = 0; n < 1500; n++) limiter.hit(`key-${String(n)}`);
    time.advance(1000);
    // Sweeps here; every old window has ended, so key-0 starts over.
    expect(limiter.hit("key-0")).toBeUndefined();
    expect(limiter.hit("key-0")).toBe(1);
  });
});
