"use client";

import { useQuery } from "@tanstack/react-query";
import { getScreen } from "@/components/screens";
import { PingCheck } from "./ping-check";
import { RealtimeCheck } from "./realtime-check";

type CheckStatus = "up" | "down";

interface Ready {
  status: "ready" | "not_ready";
  checks: { database: CheckStatus; redis: CheckStatus };
}

function isCheck(value: unknown): value is CheckStatus {
  return value === "up" || value === "down";
}

function isReady(body: unknown): body is Ready {
  if (typeof body !== "object" || body === null || !("checks" in body)) return false;
  const checks = body.checks;
  return (
    typeof checks === "object" &&
    checks !== null &&
    "database" in checks &&
    "redis" in checks &&
    isCheck(checks.database) &&
    isCheck(checks.redis)
  );
}

// /ready answers 200 when everything is up and 503 when something is down. Both
// carry the same body, so only a missing or malformed body means the API itself
// is unreachable.
async function fetchReady(): Promise<Ready> {
  const response = await fetch("/api/ready", { cache: "no-store" });
  const body: unknown = await response.json().catch(() => null);
  if (!isReady(body)) throw new Error(`API unreachable (HTTP ${String(response.status)})`);
  return body;
}

function Row({ name, status }: { name: string; status: CheckStatus | "unknown" }) {
  const colour =
    status === "up" ? "bg-green-500" : status === "down" ? "bg-red-500" : "bg-neutral-400";
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden className={`size-3 rounded-full ${colour}`} />
      <span className="w-24">{name}</span>
      <span className="text-muted-foreground">{status}</span>
    </li>
  );
}

export default function StatusPage() {
  const ready = useQuery({
    queryKey: ["ready"],
    queryFn: fetchReady,
    refetchInterval: 5000,
    retry: false,
  });

  const api: CheckStatus | "unknown" = ready.isPending ? "unknown" : ready.isError ? "down" : "up";
  // While the API is unreachable, the last results are stale, so show unknown.
  const checks = ready.isError ? undefined : ready.data?.checks;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{getScreen("/status").title}</h1>
      <ul className="space-y-2">
        <Row name="API" status={api} />
        <Row name="Postgres" status={checks?.database ?? "unknown"} />
        <Row name="Redis" status={checks?.redis ?? "unknown"} />
      </ul>
      {ready.isError && <p className="text-sm text-red-600">{ready.error.message}</p>}
      {ready.dataUpdatedAt > 0 && (
        <p className="text-sm text-muted-foreground">
          Checked {new Date(ready.dataUpdatedAt).toLocaleTimeString()}, every 5 seconds.
        </p>
      )}
      <PingCheck />
      <RealtimeCheck />
    </div>
  );
}
