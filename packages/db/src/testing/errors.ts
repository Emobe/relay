import type { Database } from "../client.ts";

// The error a statement fails with, or undefined when it succeeds. A savepoint
// keeps the test's transaction usable after a refused statement.
export async function refusal(
  db: Database,
  fn: (tx: Database) => Promise<unknown>,
): Promise<unknown> {
  return db
    .transaction(async (tx) => {
      await fn(tx);
    })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
}

// A field of the Postgres error behind a refusal. Drizzle wraps the driver's error.
function causeField(error: unknown, field: string): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause === "object" && cause !== null && field in cause) {
    return String((cause as Record<string, unknown>)[field]);
  }
  return undefined;
}

// The constraint a refusal names.
export const constraintOf = (error: unknown) => causeField(error, "constraint_name");

// The SQLSTATE a refusal carries.
export const sqlStateOf = (error: unknown) => causeField(error, "code");
