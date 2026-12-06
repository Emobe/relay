import { describe, expect, test } from "bun:test";

const entry = new URL("./seed-env.ts", import.meta.url).pathname;

function load(vars: Record<string, string>) {
  const run = Bun.spawnSync([process.execPath, "--no-env-file", entry], {
    env: { PATH: process.env["PATH"] ?? "", ...vars },
  });
  return { code: run.exitCode, stderr: run.stderr.toString() };
}

describe("seed environment", () => {
  test("names only the database URL and the auth secret when they are missing", () => {
    const { code, stderr } = load({});
    expect(code).toBe(1);
    expect(stderr).toContain("Invalid environment:");
    expect(stderr).toContain("DATABASE_URL:");
    expect(stderr).toContain("BETTER_AUTH_SECRET:");
    expect(stderr).not.toContain("REDIS_URL");
    expect(stderr).not.toContain("WEB_ORIGIN");
  });

  test("starts with just those two", () => {
    const { code, stderr } = load({
      DATABASE_URL: "postgres://relay:relay@localhost:5432/relay",
      BETTER_AUTH_SECRET: "local-only-placeholder-not-a-secret-0000",
    });
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });
});
