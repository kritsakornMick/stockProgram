"use client";

import { ActionForm } from "@/components/action-form";
import { SaveIcon, StoreIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import {
  CheckboxField,
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import {
  createCustomerAction,
  updateCustomerAction,
} from "@/features/customers/actions";

export type CustomerDefaults = {
  id?: string;
  code?: string;
  name?: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  defaultTrackLots?: boolean;
  defaultTrackExpiry?: boolean;
  defaultTrackSerial?: boolean | null;
};

function serialChoice(value: boolean | null | undefined): string {
  if (value === true) return "yes";
  if (value === false) return "no";
  return "default";
}

export function CustomerForm({
  mode,
  defaults = {},
}: {
  mode: "create" | "edit";
  defaults?: CustomerDefaults;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    mode === "create" ? createCustomerAction : updateCustomerAction,
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (mode === "create" && state.data?.id) {
      router.replace(`/admin/customers/${state.data.id}`);
    }
  }, [state, mode, router]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-2xl flex-col gap-4"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      {defaults.id ? (
        <input type="hidden" name="id" value={defaults.id} />
      ) : null}

      {mode === "create" ? (
        <FormField
          label="รหัสเจ้าของสินค้า"
          htmlFor="code"
          required
          hint="ตัวอักษรอังกฤษพิมพ์ใหญ่ ตัวเลข หรือ - ยาว 2-20 ตัว เช่น SHOP-A (แก้ไขภายหลังไม่ได้)"
          error={fieldErrors?.code}
        >
          <Input
            id="code"
            name="code"
            className="font-mono uppercase"
            autoComplete="off"
            aria-invalid={fieldErrors?.code ? true : undefined}
          />
        </FormField>
      ) : (
        <FormField label="รหัสเจ้าของสินค้า" htmlFor="code-readonly">
          <Input
            id="code-readonly"
            value={defaults.code ?? ""}
            className="font-mono"
            disabled
            readOnly
          />
        </FormField>
      )}

      <FormField label="ชื่อ" htmlFor="name" required error={fieldErrors?.name}>
        <Input
          id="name"
          name="name"
          defaultValue={defaults.name ?? ""}
          aria-invalid={fieldErrors?.name ? true : undefined}
        />
      </FormField>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          label="ผู้ติดต่อ"
          htmlFor="contactName"
          error={fieldErrors?.contactName}
        >
          <Input
            id="contactName"
            name="contactName"
            defaultValue={defaults.contactName ?? ""}
          />
        </FormField>
        <FormField label="เบอร์โทร" htmlFor="phone" error={fieldErrors?.phone}>
          <Input
            id="phone"
            name="phone"
            inputMode="tel"
            defaultValue={defaults.phone ?? ""}
          />
        </FormField>
      </div>
      <FormField
        label="อีเมล"
        htmlFor="contactEmail"
        error={fieldErrors?.email}
      >
        <Input
          id="contactEmail"
          name="email"
          type="email"
          inputMode="email"
          defaultValue={defaults.email ?? ""}
          aria-invalid={fieldErrors?.email ? true : undefined}
        />
      </FormField>
      <FormField label="ที่อยู่" htmlFor="address" error={fieldErrors?.address}>
        <Input
          id="address"
          name="address"
          defaultValue={defaults.address ?? ""}
        />
      </FormField>

      <fieldset className="flex flex-col gap-4 rounded-md border border-border bg-card p-4">
        <legend className="px-1 text-lg font-semibold">
          ค่าเริ่มต้นของสินค้าใหม่
        </legend>
        <CheckboxField
          id="defaultTrackLots"
          name="defaultTrackLots"
          label="ติดตามล็อต"
          hint="สินค้าใหม่ของเจ้าของสินค้านี้จะเปิดการติดตามล็อต เหมาะกับสินค้าที่มีเลขล็อตการผลิต"
          defaultChecked={defaults.defaultTrackLots ?? false}
        />
        <CheckboxField
          id="defaultTrackExpiry"
          name="defaultTrackExpiry"
          label="ติดตามวันหมดอายุ (BBD)"
          hint="สินค้าใหม่จะเก็บวันหมดอายุของแต่ละล็อต ต้องเปิดการติดตามล็อตด้วย เหมาะกับอาหารและเวชภัณฑ์"
          defaultChecked={defaults.defaultTrackExpiry ?? false}
        />
        {fieldErrors?.defaultTrackExpiry ? (
          <FormMessage>{fieldErrors.defaultTrackExpiry}</FormMessage>
        ) : null}
        <FormField
          label="ติดตามเลขประจำเครื่อง (Serial) ทุกชิ้น"
          htmlFor="defaultTrackSerial"
          hint="ของแจกจำนวนมากไม่ควรติดตามทีละชิ้น เลือก “ปิด” ได้ ถ้าเลือก “ตามการตั้งค่าระบบ” จะใช้ค่าในหน้าตั้งค่า"
        >
          <NativeSelect
            id="defaultTrackSerial"
            name="defaultTrackSerial"
            defaultValue={serialChoice(defaults.defaultTrackSerial)}
          >
            <option value="default">ตามการตั้งค่าระบบ</option>
            <option value="yes">เปิด</option>
            <option value="no">ปิด</option>
          </NativeSelect>
        </FormField>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>
          {mode === "create" ? (
            <StoreIcon aria-hidden="true" />
          ) : (
            <SaveIcon aria-hidden="true" />
          )}
          {mode === "create" ? "สร้างเจ้าของสินค้า" : "บันทึก"}
        </SubmitButton>
        <LinkButton href="/admin/customers" variant="secondary">
          ยกเลิก
        </LinkButton>
      </div>
    </ActionForm>
  );
}
