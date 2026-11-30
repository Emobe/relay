import { describe, expect, test } from "bun:test";

const entry = new URL("./env.ts", import.meta.url).pathname;

function load(vars: Record<string, string>) {
  const run = Bun.spawnSync([process.execPath, "--no-env-file", entry], {
    env: { PATH: process.env["PATH"] ?? "", ...vars },
  });
  return { code: run.exitCode, stderr: run.stderr.toString() };
}

describe("environment at startup", () => {
  test("exits with a message naming each missing variable", () => {
    const { code, stderr } = load({});
    expect(code).toBe(1);
    expect(stderr).toContain("Invalid environment:");
    expect(stderr).toContain("DATABASE_URL:");
    expect(stderr).toContain("REDIS_URL:");
  });

  test("starts with the local defaults", () => {
    const { code, stderr } = load({
      DATABASE_URL: "postgres://relay:relay@localhost:5432/relay",
      REDIS_URL: "redis://localhost:6379",
    });
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });
});
