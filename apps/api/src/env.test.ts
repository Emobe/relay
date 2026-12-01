import { describe, expect, test } from "bun:test";

const entry = new URL("./env.ts", import.meta.url).pathname;

function load(vars: Record<string, string>) {
  const run = Bun.spawnSync([process.execPath, "--no-env-file", entry], {
    env: { PATH: process.env["PATH"] ?? "", ...vars },
  });
  return { code: run.exitCode, stderr: run.stderr.toString() };
}

const local = {
  DATABASE_URL: "postgres://relay:relay@localhost:5432/relay",
  REDIS_URL: "redis://localhost:6379",
  WEB_ORIGIN: "http://localhost:3100",
  BETTER_AUTH_SECRET: "local-only-placeholder-not-a-secret-0000",
};

describe("environment at startup", () => {
  test("exits with a message naming each missing variable", () => {
    const { code, stderr } = load({});
    expect(code).toBe(1);
    expect(stderr).toContain("Invalid environment:");
    expect(stderr).toContain("DATABASE_URL:");
    expect(stderr).toContain("REDIS_URL:");
    expect(stderr).toContain("WEB_ORIGIN:");
    expect(stderr).toContain("BETTER_AUTH_SECRET:");
  });

  test("refuses a secret shorter than 32 characters without echoing it", () => {
    const { code, stderr } = load({ ...local, BETTER_AUTH_SECRET: "too-short-secret" });
    expect(code).toBe(1);
    expect(stderr).toContain("BETTER_AUTH_SECRET:");
    expect(stderr).not.toContain("too-short-secret");
  });

  test("starts with the local defaults", () => {
    const { code, stderr } = load(local);
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });
});
