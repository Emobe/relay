// The hosted API sleeps when idle (ADR 0004, Cold starts). Before the first
// call that needs it, the client asks /api/health until our own JSON comes
// back. That first request is also what wakes the server.

export const probeTimeoutMs = 5_000;
export const probeIntervalMs = 3_000;
export const wakeWindowSeconds = 120;

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function isHealth(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "status" in body &&
    body.status === "ok" &&
    "release" in body &&
    typeof body.release === "string"
  );
}

// True only for the API's Health body. A network error, a timeout, an error
// status, or anything else (Render's loading page or the rewrite's error page,
// both HTML) means the API is not up yet.
export async function probeHealth(
  fetchFn: Fetch = fetch,
  timeoutMs: number = probeTimeoutMs,
): Promise<boolean> {
  try {
    const response = await fetchFn("/api/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return isHealth(body);
  } catch {
    return false;
  }
}
