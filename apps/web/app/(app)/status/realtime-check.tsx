"use client";

import { useEffect, useState } from "react";

type Connection = "connecting" | "open" | "lost";

interface Beat {
  sentAt: string;
  receivedAt: number;
}

// The worker sends one every 3 seconds, so this long without one means it is
// not running or cannot reach Redis.
const NO_HEARTBEAT_AFTER_MS = 10_000;

// The browser retries on its own after a dropped stream, but gives up when an
// answer is not an event stream (the API down behind the rewrite). Then this
// component opens a new one after the same wait.
const REOPEN_AFTER_MS = 3000;

function sentAtOf(data: unknown): string | undefined {
  if (typeof data !== "string") return undefined;
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || !("sentAt" in body)) return undefined;
  return typeof body.sentAt === "string" ? body.sentAt : undefined;
}

function seconds(ms: number) {
  return `${String(Math.max(0, Math.round(ms / 1000)))} s`;
}

export function RealtimeCheck() {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [openedAt, setOpenedAt] = useState<number>();
  const [last, setLast] = useState<Beat>();
  const [count, setCount] = useState(0);
  const [now, setNow] = useState<number>();

  useEffect(() => {
    let source: EventSource | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;

    function open() {
      source = new EventSource("/api/events");
      source.addEventListener("open", () => {
        setConnection("open");
        setOpenedAt(Date.now());
      });
      source.addEventListener("heartbeat", (event) => {
        const sentAt = sentAtOf(event.data);
        if (sentAt === undefined) return;
        setLast({ sentAt, receivedAt: Date.now() });
        setCount((n) => n + 1);
      });
      source.addEventListener("error", () => {
        setConnection("lost");
        if (source?.readyState !== EventSource.CLOSED) return;
        source.close();
        reopen = setTimeout(open, REOPEN_AFTER_MS);
      });
    }

    open();
    const tick = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearTimeout(reopen);
      clearInterval(tick);
      source?.close();
    };
  }, []);

  // Quiet since the last heartbeat on this connection, or since it opened.
  const fresh = last !== undefined && openedAt !== undefined && last.receivedAt >= openedAt;
  const quietSince = fresh ? last.receivedAt : openedAt;
  const quietFor = now !== undefined && quietSince !== undefined ? now - quietSince : 0;
  const silent = connection === "open" && quietFor > NO_HEARTBEAT_AFTER_MS;
  const beating = connection === "open" && !silent && fresh;

  const colour = beating
    ? "bg-green-500"
    : silent || connection === "lost"
      ? "bg-red-500"
      : "bg-neutral-400";
  const summary =
    connection === "connecting"
      ? "Connecting"
      : connection === "lost"
        ? "Connection lost: reconnecting"
        : silent
          ? `No heartbeat for ${seconds(quietFor)}: is the worker running?`
          : beating
            ? `Heartbeat ${seconds(quietFor)} ago`
            : "Connected, waiting for the first heartbeat";

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium">Realtime</h2>
      <div className="flex items-center gap-3">
        <span aria-hidden className={`size-3 rounded-full ${colour}`} />
        <span>{summary}</span>
      </div>
      {last !== undefined && (
        <p className="text-sm text-muted-foreground">
          Last sent {new Date(last.sentAt).toLocaleTimeString()}, arrived in{" "}
          {String(Math.max(0, last.receivedAt - Date.parse(last.sentAt)))} ms. {String(count)}{" "}
          received on this page.
        </p>
      )}
    </section>
  );
}
