import { eq, lt } from "drizzle-orm";
import type { Database } from "./client.ts";
import { inOrg, type OrgId } from "./org-scope.ts";
import { idempotencyKey } from "./schema/index.ts";

// The keys clients send with each change, so a retry of a request whose
// answer was lost changes nothing. Both run in the change's own transaction,
// which holds the org's clock row, so two requests with one key take turns.

// How long a key is remembered.
const KEY_LIFE_MS = 24 * 60 * 60_000;

// What a key was used for.
export interface KeyUse {
  request: string;
  // The job it made; null when it changed one.
  jobId: string | null;
}

// What the key was used for, if it was used in the last day. Older keys of the
// organisation are dropped first, so the table stays small.
export async function keyUse(
  tx: Database,
  orgId: OrgId,
  key: string,
  wallNow: Date,
): Promise<KeyUse | undefined> {
  const expired = new Date(wallNow.getTime() - KEY_LIFE_MS);
  await tx
    .delete(idempotencyKey)
    .where(inOrg(idempotencyKey.orgId, orgId, lt(idempotencyKey.createdAt, expired)));
  const [used] = await tx
    .select({ request: idempotencyKey.request, jobId: idempotencyKey.jobId })
    .from(idempotencyKey)
    .where(inOrg(idempotencyKey.orgId, orgId, eq(idempotencyKey.key, key)));
  return used;
}

export async function rememberKey(
  tx: Database,
  orgId: OrgId,
  key: string,
  use: KeyUse,
  wallNow: Date,
): Promise<void> {
  await tx.insert(idempotencyKey).values({ orgId, key, ...use, createdAt: wallNow });
}
