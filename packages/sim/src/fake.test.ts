import { describe, expect, test } from "bun:test";
import { DELIVERY_DISTRICTS, fakeOrderAddress, parsePostcode, pointFor } from "./fake.ts";
import { createRandom } from "./random.ts";
import { metresBetween } from "./routes.ts";

describe("parsePostcode", () => {
  test.each([
    ["LS6 2AB", "LS6 2AB"],
    ["  ls6 2ab ", "LS6 2AB"],
    ["LS62AB", "LS6 2AB"],
    ["LS112AB", "LS11 2AB"],
    ["ls11   2ab", "LS11 2AB"],
  ])("%p is %p", (typed, postcode) => {
    expect(parsePostcode(typed)).toBe(postcode);
  });

  test.each([
    "",
    "LS6",
    "LS6 2A",
    "LS6 2ABC",
    "LS6 AAB",
    "M1 1AA",
    "LS5 2AB",
    "LS29 8DQ",
    "XLS6 2AB",
  ])("%p is not one in a delivery district", (typed) => {
    expect(parsePostcode(typed)).toBeUndefined();
  });
});

describe("pointFor", () => {
  test("a postcode is always in the same place, and another in its district is elsewhere", () => {
    expect(pointFor("LS6 2AB")).toEqual(pointFor("LS6 2AB"));
    expect(pointFor("LS6 2AB")).not.toEqual(pointFor("LS6 2AD"));
  });

  test("every district has one, in Leeds", () => {
    for (const district of DELIVERY_DISTRICTS) {
      expect(metresBetween(pointFor(`${district} 1AA`), [-1.549, 53.8])).toBeLessThan(5000);
    }
  });

  test("throws outside the delivery districts", () => {
    expect(() => pointFor("M1 1AA")).toThrow(RangeError);
  });
});

describe("fakeOrderAddress", () => {
  test("is a postcode a dispatcher could type, across every district", () => {
    const random = createRandom("fake-order-address");
    const districts = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const { address, postcode } = fakeOrderAddress(random);
      expect(parsePostcode(postcode)).toBe(postcode);
      expect(address).toMatch(/^\d+ .+, Leeds$/);
      districts.add(postcode.split(" ")[0] ?? "");
    }
    expect([...districts].sort()).toEqual([...DELIVERY_DISTRICTS].sort());
  });

  test("is the same for the same random", () => {
    expect(fakeOrderAddress(createRandom("a"))).toEqual(fakeOrderAddress(createRandom("a")));
  });
});
