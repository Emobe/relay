import { describe, expect, test } from "bun:test";
import { readApiError } from "./api";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

describe("readApiError", () => {
  test("400 invalid_request keeps the field names", async () => {
    const error = await readApiError(
      json(400, { status: "invalid_request", fields: ["email", 7, "password"] }),
    );
    expect(error.code).toBe("invalid_request");
    expect(error.fields).toEqual(["email", "password"]);
    expect(error.message).toBe("Check the highlighted fields.");
  });

  test("401 invalid_credentials", async () => {
    const error = await readApiError(json(401, { status: "invalid_credentials" }));
    expect(error.code).toBe("invalid_credentials");
    expect(error.message).toBe("Email or password is wrong.");
  });

  test("409 email_taken", async () => {
    const error = await readApiError(json(409, { status: "email_taken" }));
    expect(error.code).toBe("email_taken");
    expect(error.fields).toEqual([]);
  });

  test("429 rate_limited says how long to wait", async () => {
    const error = await readApiError(
      json(429, { status: "rate_limited" }, { "Retry-After": "42" }),
    );
    expect(error.code).toBe("rate_limited");
    expect(error.message).toBe("Too many attempts. Try again in 42 seconds.");
  });

  test("429 without a usable Retry-After", async () => {
    const error = await readApiError(json(429, { status: "rate_limited" }));
    expect(error.message).toBe("Too many attempts. Try again in a while.");
  });

  test("403 forbidden_origin", async () => {
    const error = await readApiError(json(403, { status: "forbidden_origin" }));
    expect(error.code).toBe("forbidden_origin");
  });

  test("503 demo_unavailable", async () => {
    const error = await readApiError(json(503, { status: "demo_unavailable" }));
    expect(error.code).toBe("demo_unavailable");
    expect(error.message).toBe("The demo is not available right now. Try again shortly.");
  });

  test("a non-JSON 5xx, such as the rewrite's error page, is unexpected", async () => {
    const error = await readApiError(
      new Response("<html>Internal Server Error</html>", { status: 500 }),
    );
    expect(error.code).toBe("unexpected");
    expect(error.status).toBe(500);
    expect(error.message).toContain("not responding");
  });

  test("an unknown status in the body is unexpected", async () => {
    const error = await readApiError(json(418, { status: "teapot", fields: ["x"] }));
    expect(error.code).toBe("unexpected");
    expect(error.fields).toEqual([]);
  });
});
