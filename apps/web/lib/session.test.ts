import { describe, expect, test } from "bun:test";
import { isMe, safeNext } from "./session";

describe("safeNext", () => {
  test("keeps a path on this site with its query and hash", () => {
    expect(safeNext("/map")).toBe("/map");
    expect(safeNext("/dispatch?date=2026-12-01#late")).toBe("/dispatch?date=2026-12-01#late");
  });

  test("falls back to / without a value", () => {
    expect(safeNext(null)).toBe("/");
    expect(safeNext("")).toBe("/");
  });

  test("refuses anything that leaves the site", () => {
    for (const value of [
      "https://example.com",
      "javascript:alert(1)",
      "//example.com",
      "/\\example.com",
      "/\t/example.com",
      "/\n/example.com",
      "map",
    ]) {
      expect(safeNext(value)).toBe("/");
    }
  });

  test("refuses the auth pages, which would loop", () => {
    expect(safeNext("/sign-in")).toBe("/");
    expect(safeNext("/sign-up?next=/map")).toBe("/");
  });
});

describe("isMe", () => {
  const me = {
    user: { name: "Priya Okafor", email: "priya@example.test" },
    organisation: { name: "Northline Couriers" },
  };

  test("accepts the API's Me body", () => {
    expect(isMe(me)).toBe(true);
  });

  test("refuses a missing or malformed part", () => {
    expect(isMe({ user: me.user })).toBe(false);
    expect(isMe({ ...me, organisation: { name: 7 } })).toBe(false);
    expect(isMe(null)).toBe(false);
  });
});
