import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "./app-env.ts";
import { clientIp } from "./client-ip.ts";

const app = new Hono<AppEnv>().get("/", (c) => c.text(clientIp(c)));

async function keyFor(headers: Record<string, string>, ip?: string) {
  const res = await app.request("/", { headers }, ip === undefined ? undefined : { ip });
  return res.text();
}

describe("clientIp", () => {
  test("takes the only forwarded address", async () => {
    expect(await keyFor({ "x-forwarded-for": "203.0.113.7" }, "10.0.0.1")).toBe("203.0.113.7");
  });

  test("takes the first address, the one Vercel writes, not the proxies after it", async () => {
    const chain = "203.0.113.7, 76.76.21.9, 172.70.1.1";
    expect(await keyFor({ "x-forwarded-for": chain }, "10.0.0.1")).toBe("203.0.113.7");
  });

  test("trims the spaces around the address", async () => {
    expect(await keyFor({ "x-forwarded-for": "  203.0.113.7  ,76.76.21.9" })).toBe("203.0.113.7");
  });

  test("falls back to the socket address when the header is empty or missing", async () => {
    expect(await keyFor({ "x-forwarded-for": "" }, "10.0.0.1")).toBe("10.0.0.1");
    expect(await keyFor({ "x-forwarded-for": " , 76.76.21.9" }, "10.0.0.1")).toBe("10.0.0.1");
    expect(await keyFor({}, "10.0.0.1")).toBe("10.0.0.1");
  });

  test("is unknown with neither header nor socket address", async () => {
    expect(await keyFor({})).toBe("unknown");
  });
});
