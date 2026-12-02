"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, type SubmitEvent } from "react";
import { Field, FormError, formText, invalidFields } from "@/components/auth-form";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { type Me, meQueryKey, safeNext, signIn, signInDemo, useMe } from "@/lib/session";

export function SignInForm() {
  const next = safeNext(useSearchParams().get("next"));
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const onSignedIn = (signedIn: Me) => {
    queryClient.setQueryData(meQueryKey, signedIn);
  };
  const submit = useMutation({ mutationFn: signIn, onSuccess: onSignedIn });
  const demo = useMutation({ mutationFn: signInDemo, onSuccess: onSignedIn });
  const busy = submit.isPending || demo.isPending;

  // Signed in, either already or just now: go on to where the user was headed.
  const signedIn = me.data != null;
  useEffect(() => {
    if (signedIn) router.replace(next);
  }, [signedIn, next, router]);

  if (signedIn) return <p className="text-sm text-muted-foreground">Signing you in…</p>;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    demo.reset();
    const form = new FormData(event.currentTarget);
    submit.mutate({ email: formText(form, "email"), password: formText(form, "password") });
  }

  const invalid = invalidFields(submit.error);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        invalid={invalid}
      />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        maxLength={128}
        invalid={invalid}
      />
      <FormError error={submit.error} />
      <Button type="submit" className="w-full" disabled={busy}>
        {submit.isPending ? "Signing in…" : "Sign in"}
      </Button>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" />
        or
        <Separator className="flex-1" />
      </div>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={busy}
        onClick={() => {
          submit.reset();
          demo.mutate();
        }}
      >
        {demo.isPending ? "Opening the demo…" : "Try the demo as a dispatcher"}
      </Button>
      <FormError error={demo.error} />
      <p className="text-center text-sm text-muted-foreground">
        New to Relay?{" "}
        <Link href="/sign-up" className="text-foreground underline underline-offset-4">
          Create an account
        </Link>
      </p>
    </form>
  );
}
