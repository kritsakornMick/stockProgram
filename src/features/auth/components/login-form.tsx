"use client";

import { ActionForm } from "@/components/action-form";
import { LogInIcon } from "lucide-react";
import { useActionState } from "react";

import { HardRedirect } from "@/components/hard-redirect";
import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { loginAction } from "@/features/auth/actions";

export function LoginForm({ initialError }: { initialError?: string }) {
  const [state, formAction] = useActionState(loginAction, null);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;
  const error = state?.ok === false ? state.error : initialError;

  if (state?.ok && state.data?.redirectTo) {
    return <HardRedirect to={state.data.redirectTo} />;
  }

  return (
    <ActionForm action={formAction} className="flex flex-col gap-4" noValidate>
      {error ? <FormMessage>{error}</FormMessage> : null}
      <FormField label="อีเมล" htmlFor="email" error={fieldErrors?.email}>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoFocus
          aria-invalid={fieldErrors?.email ? true : undefined}
        />
      </FormField>
      <FormField
        label="รหัสผ่าน"
        htmlFor="password"
        error={fieldErrors?.password}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={fieldErrors?.password ? true : undefined}
        />
      </FormField>
      <SubmitButton size="lg" pendingLabel="กำลังเข้าสู่ระบบ…">
        <LogInIcon aria-hidden="true" />
        เข้าสู่ระบบ
      </SubmitButton>
    </ActionForm>
  );
}
