"use client";

import { LogInIcon } from "lucide-react";
import { useActionState } from "react";

import { signInAction } from "@/actions/account";
import { ActionForm } from "@/components/action-form";
import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";

export function LoginForm() {
  const [state, action] = useActionState(signInAction, null);
  return (
    <ActionForm action={action} className="flex flex-col gap-4">
      {state?.ok === false ? <FormMessage>{state.error}</FormMessage> : null}
      <FormField label="ชื่อผู้ใช้" htmlFor="username">
        <Input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          required
        />
      </FormField>
      <FormField label="รหัสผ่าน" htmlFor="password">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </FormField>
      <SubmitButton size="lg" pendingLabel="กำลังเข้าสู่ระบบ…">
        <LogInIcon aria-hidden="true" />
        เข้าสู่ระบบ
      </SubmitButton>
      <p className="text-sm text-muted-foreground">
        ลืมรหัสผ่าน? แจ้งผู้ดูแลระบบให้ตั้งรหัสใหม่
      </p>
    </ActionForm>
  );
}
