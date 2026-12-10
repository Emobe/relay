import { describe, expect, test } from "bun:test";

const entry = new URL("./env.ts", import.meta.url).pathname;

const local = {
  DATABASE_URL: "postgres://relay:relay@localhost:5432/relay",
  REDIS_URL: "redis://localhost:6379",
};

function load(vars: Record<string, string>) {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `console.log((await import(${JSON.stringify(entry)})).env.SIM_SPEED)`,
    ],
    { env: { PATH: process.env["PATH"] ?? "", ...vars } },
  );
  return {
    code: run.exitCode,
    stdout: run.stdout.toString().trim(),
    stderr: run.stderr.toString(),
  };
}

describe("environment at startup", () => {
  test("exits with a message naming each missing variable", () => {
    const { code, stderr } = load({});
    expect(code).toBe(1);
    expect(stderr).toContain("Invalid environment:");
    expect(stderr).toContain("DATABASE_URL:");
    expect(stderr).toContain("REDIS_URL:");
  });

  test("starts with the local defaults, at speed 1", () => {
    const { code, stdout, stderr } = load(local);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toBe("1");
  });

  test("takes a SIM_SPEED from 1 to 60", () => {
    expect(load({ ...local, SIM_SPEED: "60" })).toMatchObject({ code: 0, stdout: "60" });
    expect(load({ ...local, SIM_SPEED: "10" })).toMatchObject({ code: 0, stdout: "10" });
  });

  test("refuses a SIM_SPEED outside 1 to 60 or not a whole number", () => {
    for (const speed of ["0", "61", "1.5", "abc"]) {
      const { code, stderr } = load({ ...local, SIM_SPEED: speed });
      expect(code).toBe(1);
      expect(stderr).toContain("SIM_SPEED:");
    }
  });
});
