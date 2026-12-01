"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type SubmitEvent } from "react";
import { Field, FormError, formText, invalidFields } from "@/components/auth-form";
import { Button } from "@/components/ui/button";
import { meQueryKey, signUp, useMe } from "@/lib/session";

export function SignUpForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const submit = useMutation({
    mutationFn: signUp,
    onSuccess: (signedUp) => {
      queryClient.setQueryData(meQueryKey, signedUp);
    },
  });

  const signedIn = me.data != null;
  useEffect(() => {
    if (signedIn) router.replace("/");
  }, [signedIn, router]);

  if (signedIn) return <p className="text-sm text-muted-foreground">Signing you in…</p>;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit.mutate({
      name: formText(form, "name"),
      email: formText(form, "email"),
      password: formText(form, "password"),
      organisationName: formText(form, "organisationName"),
    });
  }

  // Limits match the API's SignUp schema.
  const invalid = invalidFields(submit.error);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field
        name="name"
        label="Your name"
        autoComplete="name"
        required
        maxLength={100}
        invalid={invalid}
      />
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
        autoComplete="new-password"
        required
        minLength={8}
        maxLength={128}
        hint="8 to 128 characters."
        invalid={invalid}
      />
      <Field
        name="organisationName"
        label="Organisation name"
        autoComplete="organization"
        required
        maxLength={100}
        invalid={invalid}
      />
      <FormError error={submit.error} />
      <Button type="submit" className="w-full" disabled={submit.isPending}>
        {submit.isPending ? "Creating your account…" : "Create account"}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/sign-in" className="text-foreground underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </form>
  );
}
