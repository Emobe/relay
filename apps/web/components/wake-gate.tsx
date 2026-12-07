"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { probeHealth, probeIntervalMs, wakeWindowSeconds } from "@/lib/wake";

async function checkAwake(): Promise<true> {
  if (await probeHealth()) return true;
  throw new Error("The API is not up yet.");
}

// Holds back the screens until the API answers /health, so nothing waits on
// Vercel's long proxy timeout while the free server starts (ADR 0004).
export function WakeGate({ children }: { children: ReactNode }) {
  const [seconds, setSeconds] = useState(0);
  const gaveUp = seconds >= wakeWindowSeconds;
  const awake = useQuery({
    queryKey: ["api-awake"],
    queryFn: checkAwake,
    retry: false,
    // Once awake, other screens do not ask again. AuthGate covers the API
    // going away later.
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.data === true || gaveUp ? false : probeIntervalMs),
  });
  const isAwake = awake.data === true;

  useEffect(() => {
    if (isAwake || gaveUp) return;
    const timer = setInterval(() => {
      setSeconds((elapsed) => elapsed + 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [isAwake, gaveUp]);

  if (isAwake) return children;

  // A local API answers at once, so only show the waking screen once a check
  // has failed or the first one is slow.
  const waking = awake.isError || seconds >= 1;
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <div role="status" className="max-w-sm space-y-3 text-center text-sm text-muted-foreground">
        {!waking && <p>Connecting…</p>}
        {waking && !gaveUp && (
          <>
            <p className="text-base font-medium text-foreground">Waking up the demo server</p>
            <p>The free server sleeps when nobody is using it and takes up to a minute to start.</p>
            <p>Waiting {seconds} s</p>
          </>
        )}
        {gaveUp && (
          <>
            <p className="text-base font-medium text-foreground">The demo server did not wake up</p>
            <p>It has not answered for 2 minutes. Try again, or come back later.</p>
            <Button
              onClick={() => {
                setSeconds(0);
                void awake.refetch();
              }}
            >
              Try again
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
