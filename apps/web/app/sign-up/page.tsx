import { AuthCard } from "@/components/auth-form";
import { SignUpForm } from "./sign-up-form";

// Public screen: no sidebar.
export default function Page() {
  return (
    <AuthCard
      title="Create an account"
      description="Sign up to create a new organisation. You will be its admin."
    >
      <SignUpForm />
    </AuthCard>
  );
}
