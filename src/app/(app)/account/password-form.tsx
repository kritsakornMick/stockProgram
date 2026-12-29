"use client";

import { KeyRoundIcon } from "lucide-react";
import { useActionState } from "react";

import { changePasswordAction } from "@/actions/account";
import { ActionForm } from "@/components/action-form";
import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";

export function PasswordForm({ username }: { username: string }) {
  const [state, action] = useActionState(changePasswordAction, null);
  return (
    <ActionForm
      action={action}
      className="flex max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5"
    >
      {state?.ok === false ? <FormMessage>{state.error}</FormMessage> : null}
      {state?.ok ? (
        <FormMessage tone="success">เปลี่ยนรหัสผ่านแล้ว</FormMessage>
      ) : null}
      {/* Lets a password manager save the new password under the right name. */}
      <input
        type="text"
        name="username"
        autoComplete="username"
        defaultValue={username}
        readOnly
        hidden
      />
      <FormField label="รหัสผ่านปัจจุบัน" htmlFor="current">
        <Input
          id="current"
          name="current"
          type="password"
          autoComplete="current-password"
          required
        />
      </FormField>
      <FormField
        label="รหัสผ่านใหม่"
        htmlFor="next"
        hint="อย่างน้อย 8 ตัวอักษร"
      >
        <Input
          id="next"
          name="next"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
      </FormField>
      <FormField label="รหัสผ่านใหม่อีกครั้ง" htmlFor="again">
        <Input
          id="again"
          name="again"
          type="password"
          autoComplete="new-password"
          required
        />
      </FormField>
      <div>
        <SubmitButton>
          <KeyRoundIcon aria-hidden="true" />
          บันทึกรหัสผ่านใหม่
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
