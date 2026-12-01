"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/session";

type PingState = "waiting" | "active" | "completed" | "failed";

interface Ping {
  id: string;
  state: PingState;
  enqueuedAt: string;
  finishedAt?: string;
}

// The API refuses pings to anyone but an admin; this keeps the page in step.
const ADMINS_ONLY = "Only admins can send a ping.";

// A ping still waiting after this long means no worker is consuming the queue.
const NO_WORKER_AFTER_MS = 10_000;

function isPing(body: unknown): body is Ping {
  if (typeof body !== "object" || body === null) return false;
  return (
    "id" in body &&
    typeof body.id === "string" &&
    "enqueuedAt" in body &&
    typeof body.enqueuedAt === "string" &&
    "state" in body &&
    (body.state === "waiting" ||
      body.state === "active" ||
      body.state === "completed" ||
      body.state === "failed")
  );
}

async function readPing(response: Response): Promise<Ping> {
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 503) throw new Error("Queue unavailable: Redis is unreachable");
  // The role can change mid-session; the next request tells us.
  if (response.status === 403) throw new Error(ADMINS_ONLY);
  if (!isPing(body)) throw new Error(`Ping failed (HTTP ${String(response.status)})`);
  return body;
}

const sendPing = async () => readPing(await fetch("/api/ping", { method: "POST" }));
const fetchPing = async (id: string) =>
  readPing(await fetch(`/api/ping/${id}`, { cache: "no-store" }));

function isFinished(ping: Ping | undefined) {
  return ping?.state === "completed" || ping?.state === "failed";
}

function summary(ping: Ping, now: number) {
  const enqueued = Date.parse(ping.enqueuedAt);
  if (ping.finishedAt !== undefined) {
    const took = Date.parse(ping.finishedAt) - enqueued;
    return `${ping.state === "completed" ? "Completed" : "Failed"} by the worker in ${String(took)} ms`;
  }
  if (ping.state === "waiting" && now - enqueued > NO_WORKER_AFTER_MS) {
    return "Still waiting: no worker picked it up";
  }
  return ping.state === "active" ? "The worker is handling it" : "Waiting for the worker";
}

export function PingCheck() {
  const role = useMe().data?.role;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium">Queue</h2>
      {role === "admin" && <PingControls />}
      {role === "dispatcher" && <p className="text-sm text-muted-foreground">{ADMINS_ONLY}</p>}
      {role === undefined && (
        <p className="text-sm text-muted-foreground">Waiting for the API to check your role.</p>
      )}
    </section>
  );
}

function PingControls() {
  const send = useMutation({ mutationFn: sendPing });
  const sent = send.data;

  const ping = useQuery({
    queryKey: ["ping", sent?.id],
    queryFn: () => fetchPing(sent?.id ?? ""),
    enabled: sent !== undefined,
    retry: false,
    refetchInterval: (query) => (isFinished(query.state.data) ? false : 500),
  });

  const current = ping.data ?? sent;
  const colour =
    current?.state === "completed"
      ? "bg-green-500"
      : current?.state === "failed"
        ? "bg-red-500"
        : "bg-neutral-400";
  const error = send.error ?? ping.error;

  return (
    <>
      <div className="flex items-center gap-3">
        <Button
          onClick={() => {
            send.mutate();
          }}
          disabled={send.isPending}
        >
          Send ping
        </Button>
        {current !== undefined && !error && (
          <span className="flex items-center gap-2">
            <span aria-hidden className={`size-3 rounded-full ${colour}`} />
            <span>{current.state}</span>
            <span className="text-muted-foreground">{summary(current, ping.dataUpdatedAt)}</span>
          </span>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error.message}</p>}
    </>
  );
}
