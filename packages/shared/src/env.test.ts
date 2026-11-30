import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { parseEnv } from "./env.ts";

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().positive(),
});

const valid = {
  DATABASE_URL: "postgres://relay:relay@localhost:5432/relay",
  PORT: "3000",
};

describe("parseEnv", () => {
  test("returns typed values for a valid environment", () => {
    expect(parseEnv(schema, valid)).toEqual({
      ok: true,
      env: { DATABASE_URL: valid.DATABASE_URL, PORT: 3000 },
    });
  });

  test("drops variables the schema does not name", () => {
    const result = parseEnv(schema, { ...valid, HOME: "/home/someone" });
    expect(result.ok && Object.keys(result.env)).toEqual(["DATABASE_URL", "PORT"]);
  });

  test("names a missing variable", () => {
    const result = parseEnv(schema, { PORT: "3000" });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("DATABASE_URL:");
  });

  test("rejects a URL with the wrong scheme", () => {
    const result = parseEnv(schema, {
      ...valid,
      DATABASE_URL: "http://localhost",
    });
    expect(!result.ok && result.message).toContain("DATABASE_URL:");
  });

  test("lists every invalid variable at once", () => {
    const result = parseEnv(schema, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toStartWith("Invalid environment:");
    expect(result.message).toContain("DATABASE_URL:");
    expect(result.message).toContain("PORT:");
  });

  test("never echoes the invalid value", () => {
    const secret = "mysql://admin:hunter2@db.example/relay";
    const result = parseEnv(schema, { ...valid, DATABASE_URL: secret });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).not.toContain("hunter2");
  });
});
