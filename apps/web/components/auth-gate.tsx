"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useMe } from "@/lib/session";

// Wraps the signed-in screens. The API is what protects data; this only keeps
// signed-out people out of the screens. No proxy.ts: Proxy runs on Node hosted
// (ADR 0003, invariant 7), so the check is on the client.
export function AuthGate({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();

  const signedOut = me.data === null;
  useEffect(() => {
    if (!signedOut) return;
    const here = `${window.location.pathname}${window.location.search}`;
    router.replace(`/sign-in?next=${encodeURIComponent(here)}`);
  }, [signedOut, router]);

  // Only the first check shows this. A failed check is an answer too: later
  // refetches set status back to pending, which must not unmount the screens.
  const checking = me.data === undefined && me.errorUpdateCount === 0;
  if (checking || signedOut) {
    return (
      <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">
        Checking your session…
      </div>
    );
  }

  // The API could not be asked (down, or the database is). Show the screens
  // anyway, so the status page can say what is down; every data call still
  // needs a session at the API.
  return (
    <>
      {children}
      {(me.isError || me.data === undefined) && (
        <p
          role="status"
          className="fixed right-4 bottom-4 max-w-sm rounded-lg border bg-background p-3 text-sm shadow-md"
        >
          Cannot reach the API to check your session. Retrying every 5 seconds.
        </p>
      )}
    </>
  );
}
