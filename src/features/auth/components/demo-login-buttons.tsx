"use client";

import { EyeIcon } from "lucide-react";
import { useActionState } from "react";

import { ActionForm } from "@/components/action-form";
import { FormMessage } from "@/components/form-controls";
import { HardRedirect } from "@/components/hard-redirect";
import { SubmitButton } from "@/components/submit-button";
import { demoSignInAction } from "@/features/auth/actions";

function DemoButton({
  kind,
  label,
}: {
  kind: "staff" | "customer";
  label: string;
}) {
  const [state, formAction] = useActionState(demoSignInAction, null);

  if (state?.ok && state.data?.redirectTo) {
    return <HardRedirect to={state.data.redirectTo} />;
  }
  return (
    <ActionForm action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="kind" value={kind} />
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <SubmitButton
        size="lg"
        variant="secondary"
        pendingLabel="กำลังเข้าสู่ระบบ…"
      >
        <EyeIcon aria-hidden="true" />
        {label}
      </SubmitButton>
    </ActionForm>
  );
}

// Two one-click buttons for the public demo. Rendered by the login page only while the server
// switch DEMO_LOGIN_ENABLED is "true".
export function DemoLoginButtons() {
  return (
    <section
      aria-labelledby="demo-login-title"
      data-testid="demo-login"
      className="mt-2 flex flex-col gap-3 border-t border-border pt-4"
    >
      <h2 id="demo-login-title" className="text-base font-semibold">
        ทดลองใช้งาน
      </h2>
      <DemoButton kind="staff" label="เข้าดูตัวอย่าง (พนักงาน)" />
      <DemoButton kind="customer" label="เข้าดูตัวอย่าง (ลูกค้า)" />
      <p className="text-base text-muted-foreground">
        บัญชีตัวอย่าง ดูได้อย่างเดียว ไม่สามารถแก้ไขข้อมูล
      </p>
    </section>
  );
}
