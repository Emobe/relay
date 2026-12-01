import { Suspense } from "react";
import { AuthCard } from "@/components/auth-form";
import { SignInForm } from "./sign-in-form";

// Public screen: no sidebar. The form reads ?next= on the client, so it sits
// in Suspense and the card around it is prerendered (Next.js useSearchParams docs).
export default function Page() {
  return (
    <AuthCard title="Sign in" description="Sign in to Relay with your email and password.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <SignInForm />
      </Suspense>
    </AuthCard>
  );
}
