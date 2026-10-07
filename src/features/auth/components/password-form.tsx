"use client";

import { ActionForm } from "@/components/action-form";
import { KeyRoundIcon } from "lucide-react";
import { useActionState } from "react";

import { HardRedirect } from "@/components/hard-redirect";
import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { changePasswordAction } from "@/features/auth/actions";
import { MIN_PASSWORD_LENGTH } from "@/features/auth/schemas";

export function PasswordForm() {
  const [state, formAction] = useActionState(changePasswordAction, null);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;
  const error = state?.ok === false ? state.error : undefined;

  if (state?.ok && state.data?.redirectTo) {
    return <HardRedirect to={state.data.redirectTo} />;
  }

  return (
    <ActionForm action={formAction} className="flex flex-col gap-4" noValidate>
      {error ? <FormMessage>{error}</FormMessage> : null}
      <FormField
        label="รหัสผ่านปัจจุบัน"
        htmlFor="currentPassword"
        error={fieldErrors?.currentPassword}
      >
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          aria-invalid={fieldErrors?.currentPassword ? true : undefined}
        />
      </FormField>
      <FormField
        label="รหัสผ่านใหม่"
        htmlFor="newPassword"
        hint={`อย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร และต้องไม่ซ้ำกับรหัสเดิม`}
        error={fieldErrors?.newPassword}
      >
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={fieldErrors?.newPassword ? true : undefined}
        />
      </FormField>
      <FormField
        label="ยืนยันรหัสผ่านใหม่"
        htmlFor="confirmPassword"
        error={fieldErrors?.confirmPassword}
      >
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={fieldErrors?.confirmPassword ? true : undefined}
        />
      </FormField>
      <SubmitButton size="lg">
        <KeyRoundIcon aria-hidden="true" />
        เปลี่ยนรหัสผ่าน
      </SubmitButton>
    </ActionForm>
  );
}
