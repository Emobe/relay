import { AuthCard } from "@/components/auth-form";
import { WakeGate } from "@/components/wake-gate";
import { SignUpForm } from "./sign-up-form";

// Public screen: no sidebar.
export default function Page() {
  return (
    <WakeGate>
      <AuthCard title="Create an account" description="Sign up to create a new organisation.">
        <SignUpForm />
      </AuthCard>
    </WakeGate>
  );
}
