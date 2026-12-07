import { describe, expect, test } from "bun:test";
import { probeHealth } from "./wake";

const answer = (response: Response) => () => Promise.resolve(response);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("probeHealth", () => {
  test("the API's Health body means awake", async () => {
    expect(await probeHealth(answer(json(200, { status: "ok", release: "dev" })))).toBe(true);
  });

  test("asks /api/health without caching", async () => {
    let asked: { input: string; init: RequestInit } | undefined;
    await probeHealth((input, init) => {
      asked = { input, init };
      return Promise.resolve(json(200, { status: "ok", release: "dev" }));
    });
    expect(asked?.input).toBe("/api/health");
    expect(asked?.init.cache).toBe("no-store");
  });

  test("a loading page served as 200 HTML means waking", async () => {
    const page = new Response("<html>Service waking up</html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
    expect(await probeHealth(answer(page))).toBe(false);
  });

  test("an error status means waking, even with our body", async () => {
    expect(await probeHealth(answer(json(502, { status: "ok", release: "dev" })))).toBe(false);
  });

  test("JSON that is not the Health body means waking", async () => {
    expect(await probeHealth(answer(json(200, { status: "ok" })))).toBe(false);
    expect(await probeHealth(answer(json(200, null)))).toBe(false);
  });

  test("a network error means waking", async () => {
    expect(await probeHealth(() => Promise.reject(new TypeError("Failed to fetch")))).toBe(false);
  });

  test("no answer before the timeout means waking", async () => {
    const hang = (_input: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("timed out", "TimeoutError"));
        });
      });
    expect(await probeHealth(hang, 10)).toBe(false);
  });
});
