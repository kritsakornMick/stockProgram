"use client";

import { ActionForm } from "@/components/action-form";
import { SaveIcon } from "lucide-react";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import {
  CheckboxField,
  FormField,
  FormMessage,
} from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { updateSettingsAction } from "@/features/settings/actions";

export function SettingsForm({
  adjustAdminThreshold,
  serialDefaultNewProducts,
}: {
  adjustAdminThreshold: number;
  serialDefaultNewProducts: boolean;
}) {
  const [state, formAction] = useActionState(updateSettingsAction, null);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-xl flex-col gap-5"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <FormField
        label="จำนวนปรับสต็อกที่ต้องให้แอดมินอนุมัติ"
        htmlFor="adjustAdminThreshold"
        hint="การปรับสต็อกที่มากกว่าจำนวนนี้ (ชิ้น) ต้องให้ผู้ดูแลระบบอนุมัติ ใช้ตั้งแต่เฟสถัดไป"
        error={fieldErrors?.adjustAdminThreshold}
      >
        <Input
          id="adjustAdminThreshold"
          name="adjustAdminThreshold"
          inputMode="numeric"
          defaultValue={String(adjustAdminThreshold)}
          aria-invalid={fieldErrors?.adjustAdminThreshold ? true : undefined}
        />
      </FormField>
      <CheckboxField
        id="serialDefaultNewProducts"
        name="serialDefaultNewProducts"
        label="เปิดการติดตาม Serial เป็นค่าเริ่มต้นของสินค้าใหม่"
        hint="ต้องสแกนเลขประจำเครื่องทุกชิ้นตอนรับเข้าและตอนหยิบ ตั้งแยกรายเจ้าของสินค้าและรายสินค้าได้"
        defaultChecked={serialDefaultNewProducts}
      />
      <div>
        <SubmitButton>
          <SaveIcon aria-hidden="true" />
          บันทึกการตั้งค่า
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
