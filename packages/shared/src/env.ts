import type { z } from "zod";

export type EnvSource = Record<string, string | undefined>;

export type EnvResult<T> = { ok: true; env: T } | { ok: false; message: string };

// Lists each invalid variable by name. Zod messages name types, never values,
// so a secret in a malformed variable is not echoed.
function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  const lines = issues.map((issue) => {
    const name = issue.path.map(String).join(".") || "(environment)";
    return `  ${name}: ${issue.message}`;
  });
  return ["Invalid environment:", ...lines].join("\n");
}

export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: EnvSource,
): EnvResult<z.output<S>> {
  const result = schema.safeParse(source);
  if (result.success) return { ok: true, env: result.data };
  return { ok: false, message: describeIssues(result.error.issues) };
}

// Validates at startup. On failure prints the reasons and exits, so an app
// never runs with a missing or malformed setting.
export function loadEnv<S extends z.ZodType>(
  schema: S,
  source: EnvSource = process.env,
): z.output<S> {
  const result = parseEnv(schema, source);
  if (result.ok) return result.env;
  console.error(result.message);
  process.exit(1);
}
