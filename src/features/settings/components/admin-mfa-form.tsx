"use client";

import { SaveIcon } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import { CheckboxField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { updateAdminMfaAction } from "@/features/settings/actions";
import { actionError } from "@/lib/errors";

const FACTOR_REQUIRED_MESSAGE = actionError("MFA_FACTOR_REQUIRED").message;

// "บังคับแอดมินยืนยันตัวตน 2 ขั้นตอน (MFA)": the owner decision of 2026-10-13 makes admin MFA
// optional, off for now. Turning it on needs the signed-in admin to have a verified factor; the
// database refuses it otherwise and this form then links to the enrolment page.
export function AdminMfaForm({ required }: { required: boolean }) {
  const [state, formAction] = useActionState(updateAdminMfaAction, null);

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  const needsEnrolment =
    state?.ok === false && state.error === FACTOR_REQUIRED_MESSAGE;

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-xl flex-col gap-4"
      noValidate
      data-testid="admin-mfa-form"
    >
      <h2 className="text-[22px] font-semibold">ความปลอดภัยของแอดมิน</h2>
      {state?.ok === false && state.error ? (
        <FormMessage>
          {state.error}
          {state.detail ? ` (${state.detail})` : ""}
        </FormMessage>
      ) : null}
      {needsEnrolment ? (
        <Link
          href="/mfa/enroll"
          className="text-base font-semibold text-primary underline underline-offset-4"
        >
          ไปตั้งค่า MFA ของบัญชีนี้
        </Link>
      ) : null}
      <CheckboxField
        id="admin-mfa-required"
        name="adminMfaRequired"
        label="บังคับแอดมินยืนยันตัวตน 2 ขั้นตอน (MFA)"
        hint="คำเตือน: เมื่อเปิด แอดมินทุกคนต้องตั้งค่า MFA และกรอกรหัส 6 หลักทุกครั้งที่เข้าสู่ระบบ และคุณต้องตั้งค่า MFA ของตัวเองก่อนจึงจะเปิดได้"
        defaultChecked={required}
      />
      <div>
        <SubmitButton>
          <SaveIcon aria-hidden="true" />
          บันทึกความปลอดภัย
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
