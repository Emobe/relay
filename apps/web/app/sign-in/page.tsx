import { Suspense } from "react";
import { AuthCard } from "@/components/auth-form";
import { WakeGate } from "@/components/wake-gate";
import { SignInForm } from "./sign-in-form";

// Public screen: no sidebar. The form reads ?next= on the client, so it sits
// in Suspense (Next.js useSearchParams docs). WakeGate shows the card once the
// API answers.
export default function Page() {
  return (
    <WakeGate>
      <AuthCard title="Sign in" description="Sign in to Relay with your email and password.">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <SignInForm />
        </Suspense>
      </AuthCard>
    </WakeGate>
  );
}
