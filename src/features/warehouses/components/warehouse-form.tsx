"use client";

import { ActionForm } from "@/components/action-form";
import { SaveIcon, WarehouseIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { FormField, FormGrid, FormMessage } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import {
  createWarehouseAction,
  updateWarehouseAction,
} from "@/features/warehouses/actions";

export function WarehouseForm({
  mode,
  defaults = {},
}: {
  mode: "create" | "edit";
  defaults?: {
    id?: string;
    code?: string;
    name?: string;
    address?: string | null;
  };
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    mode === "create" ? createWarehouseAction : updateWarehouseAction,
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (mode === "create" && state.data?.id) {
      router.replace(`/admin/warehouses/${state.data.id}`);
    }
  }, [state, mode, router]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      {defaults.id ? (
        <input type="hidden" name="id" value={defaults.id} />
      ) : null}

      <FormGrid>
        {mode === "create" ? (
          <FormField
            label="รหัสคลัง"
            htmlFor="code"
            required
            hint="ตัวอักษรอังกฤษพิมพ์ใหญ่ ตัวเลข หรือ - ยาว 2-20 ตัว เช่น WH1 (แก้ไขภายหลังไม่ได้) ระบบจะสร้างตำแหน่ง RECEIVING และ DAMAGED ให้อัตโนมัติ"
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
          <FormField label="รหัสคลัง" htmlFor="code-readonly">
            <Input
              id="code-readonly"
              value={defaults.code ?? ""}
              className="font-mono"
              disabled
              readOnly
            />
          </FormField>
        )}
        <FormField
          label="ชื่อคลัง"
          htmlFor="name"
          required
          error={fieldErrors?.name}
        >
          <Input
            id="name"
            name="name"
            defaultValue={defaults.name ?? ""}
            aria-invalid={fieldErrors?.name ? true : undefined}
          />
        </FormField>
        <FormField
          label="ที่อยู่"
          htmlFor="address"
          error={fieldErrors?.address}
          className="md:col-span-2"
        >
          <Input
            id="address"
            name="address"
            defaultValue={defaults.address ?? ""}
          />
        </FormField>
      </FormGrid>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>
          {mode === "create" ? (
            <WarehouseIcon aria-hidden="true" />
          ) : (
            <SaveIcon aria-hidden="true" />
          )}
          {mode === "create" ? "สร้างคลัง" : "บันทึก"}
        </SubmitButton>
        <LinkButton href="/admin/warehouses" variant="secondary">
          ยกเลิก
        </LinkButton>
      </div>
    </ActionForm>
  );
}
