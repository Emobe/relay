import type { SignInInput, SignInResult, SignUpInput, SignUpResult, Signed } from "./accounts.ts";

// The demo dispatcher behind "Try the demo as a dispatcher" (PRODUCT.md, ADR
// 0003). Everyone who presses the button signs into this one account. All of
// it is fake (invariant 10): .example is a reserved domain.
export type DemoAccount = SignUpInput;

export const DEMO_DISPATCHER = {
  name: "Demo Dispatcher",
  email: "demo@northline.example",
  organisationName: "Northline Couriers",
};

// Derived from the auth secret, so the password is in no file and no variable
// of its own: locally it follows from the placeholder secret, hosted from the
// real one, which nobody reads. Rotating the secret orphans the stored hash
// until the demo account is reset.
export function demoPassword(secret: string): string {
  return new Bun.CryptoHasher("sha256", secret).update("relay demo dispatcher").digest("base64url");
}

export type DemoResult = ({ ok: true } & Signed) | { ok: false; reason: "demo_unavailable" };

interface Credentials {
  signIn(input: SignInInput, headers: Headers): Promise<SignInResult>;
  signUp(input: SignUpInput, headers: Headers): Promise<SignUpResult>;
}

// Signs into the demo account, creating it on first use. Two first presses in
// this process share one sign-up; one in another process ends in email_taken,
// and the sign-in after it still succeeds. A demo account that exists with
// another password is unavailable rather than an error.
export function createDemoSignIn(accounts: Credentials, account: DemoAccount) {
  const credentials = { email: account.email, password: account.password };
  let creating: Promise<SignUpResult> | undefined;

  return async (headers: Headers): Promise<DemoResult> => {
    const first = await accounts.signIn(credentials, headers);
    if (first.ok) return first;

    creating ??= accounts.signUp(account, headers).finally(() => {
      creating = undefined;
    });
    await creating;

    const second = await accounts.signIn(credentials, headers);
    if (second.ok) return second;
    console.error("demo: the demo account exists but its password does not match");
    return { ok: false, reason: "demo_unavailable" };
  };
}
