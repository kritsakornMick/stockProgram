"use client";

import { ActionForm } from "@/components/action-form";
import { PackagePlusIcon, SaveIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { useFeatures } from "@/components/features-provider";
import { LinkButton } from "@/components/link-button";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import {
  createProductAction,
  updateProductAction,
} from "@/features/products/actions";

export type ProductDefaults = {
  id?: string;
  customerId?: string;
  customerLabel?: string;
  sku?: string;
  name?: string;
  description?: string | null;
  unit?: string;
  barcode?: string | null;
  reorderPoint?: number;
  // THB per base unit, as text; empty = none.
  standardCost?: string;
  // THB per base unit, as text; empty = no price, 0 = free goods.
  sellingPrice?: string;
  trackLots?: boolean;
  trackExpiry?: boolean;
  trackSerial?: boolean;
};

function flagValue(value: boolean | undefined, mode: "create" | "edit") {
  if (mode === "create") return "default";
  return value ? "yes" : "no";
}

function FlagSelect({
  id,
  label,
  hint,
  mode,
  value,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  mode: "create" | "edit";
  value: boolean | undefined;
  error?: string;
}) {
  return (
    <FormField label={label} htmlFor={id} hint={hint} error={error}>
      <NativeSelect id={id} name={id} defaultValue={flagValue(value, mode)}>
        {mode === "create" ? (
          <option value="default">ตามค่าเริ่มต้นของเจ้าของสินค้า</option>
        ) : null}
        <option value="yes">เปิด</option>
        <option value="no">ปิด</option>
      </NativeSelect>
    </FormField>
  );
}

export function ProductForm({
  mode,
  customers = [],
  defaults = {},
}: {
  mode: "create" | "edit";
  customers?: CustomerOption[];
  defaults?: ProductDefaults;
}) {
  const router = useRouter();
  const features = useFeatures();
  const [state, formAction] = useActionState(
    mode === "create" ? createProductAction : updateProductAction,
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (mode === "create" && state.data?.id) {
      router.replace(`/products/${state.data.id}`);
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
          label="เจ้าของสินค้า"
          htmlFor="customerId"
          required
          hint="เลือกแล้วเปลี่ยนภายหลังไม่ได้"
          error={fieldErrors?.customerId}
        >
          <NativeSelect
            id="customerId"
            name="customerId"
            defaultValue={defaults.customerId ?? ""}
            aria-invalid={fieldErrors?.customerId ? true : undefined}
          >
            <option value="">เลือกเจ้าของสินค้า</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.code} · {customer.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      ) : (
        <FormField
          label="เจ้าของสินค้า"
          htmlFor="customer-readonly"
          hint="เปลี่ยนไม่ได้ เพราะจะทำให้ประวัติสต็อกผิด"
        >
          <Input
            id="customer-readonly"
            value={defaults.customerLabel ?? ""}
            disabled
            readOnly
          />
        </FormField>
      )}

      <FormField
        label="รหัสสินค้า (Material Code)"
        htmlFor="sku"
        required
        error={fieldErrors?.sku}
      >
        <Input
          id="sku"
          name="sku"
          defaultValue={defaults.sku ?? ""}
          className="font-mono"
          autoComplete="off"
          aria-invalid={fieldErrors?.sku ? true : undefined}
        />
      </FormField>
      <FormField
        label="ชื่อสินค้า"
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
        label="คำอธิบาย"
        htmlFor="description"
        error={fieldErrors?.description}
      >
        <Input
          id="description"
          name="description"
          defaultValue={defaults.description ?? ""}
        />
      </FormField>
      <div className="grid gap-4 md:grid-cols-3">
        <FormField
          label="หน่วยนับ"
          htmlFor="unit"
          hint="หน่วยฐานของสต็อกและรายงาน"
          error={fieldErrors?.unit}
        >
          <Input
            id="unit"
            name="unit"
            defaultValue={defaults.unit ?? "EA"}
            className="font-mono"
          />
        </FormField>
        <FormField
          label="บาร์โค้ด (ถ้ามี)"
          htmlFor="barcode"
          error={fieldErrors?.barcode}
        >
          <Input
            id="barcode"
            name="barcode"
            inputMode="numeric"
            defaultValue={defaults.barcode ?? ""}
            className="font-mono"
          />
        </FormField>
        <FormField
          label="จุดสั่งเติม"
          htmlFor="reorderPoint"
          hint="แจ้งเตือนเมื่อสต็อกต่ำกว่าจำนวนนี้"
          error={fieldErrors?.reorderPoint}
        >
          <Input
            id="reorderPoint"
            name="reorderPoint"
            inputMode="numeric"
            defaultValue={String(defaults.reorderPoint ?? 0)}
          />
        </FormField>
      </div>

      <FormField
        label="ต้นทุนมาตรฐาน (บาท/EA)"
        htmlFor="standardCost"
        hint="ใช้เป็นต้นทุนตั้งต้นตอนรับสินค้าที่ไม่ได้กรอกต้นทุน ไม่กรอกก็ได้"
        error={fieldErrors?.standardCost}
      >
        <Input
          id="standardCost"
          name="standardCost"
          inputMode="decimal"
          defaultValue={defaults.standardCost ?? ""}
          className="w-48 text-right tabular-nums"
          autoComplete="off"
          aria-invalid={fieldErrors?.standardCost ? true : undefined}
        />
      </FormField>

      <FormField
        label="ราคาขาย (บาท/EA)"
        htmlFor="sellingPrice"
        hint="ใช้เป็นราคาตั้งต้นตอนเบิก/ขาย ใส่ 0 ได้ถ้าเป็นของแจก/ตัวอย่าง"
        error={fieldErrors?.sellingPrice}
      >
        <Input
          id="sellingPrice"
          name="sellingPrice"
          inputMode="decimal"
          defaultValue={defaults.sellingPrice ?? ""}
          className="w-48 text-right tabular-nums"
          autoComplete="off"
          aria-invalid={fieldErrors?.sellingPrice ? true : undefined}
        />
      </FormField>

      {features.lots || features.serials ? (
        <fieldset className="flex flex-col gap-4 rounded-md border border-border bg-card p-4">
          <legend className="px-1 text-lg font-semibold">
            การติดตามสินค้า
          </legend>
          {features.lots ? (
            <FlagSelect
              id="trackLots"
              label="ติดตามล็อต"
              hint="เก็บเลขล็อตการผลิตของสินค้า"
              mode={mode}
              value={defaults.trackLots}
              error={fieldErrors?.trackLots}
            />
          ) : null}
          {features.lots ? (
            <FlagSelect
              id="trackExpiry"
              label="ติดตามวันหมดอายุ (BBD)"
              hint="เก็บวันหมดอายุของแต่ละล็อต ต้องเปิดการติดตามล็อตด้วย"
              mode={mode}
              value={defaults.trackExpiry}
              error={fieldErrors?.trackExpiry}
            />
          ) : null}
          {features.serials ? (
            <FlagSelect
              id="trackSerial"
              label="ติดตามเลขประจำเครื่อง (Serial)"
              hint="ต้องสแกนเลขประจำเครื่องทุกชิ้นตอนรับเข้าและตอนหยิบ เปลี่ยนไม่ได้เมื่อสินค้ามีสต็อกหรือประวัติ Serial แล้ว"
              mode={mode}
              value={defaults.trackSerial}
              error={fieldErrors?.trackSerial}
            />
          ) : null}
        </fieldset>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <SubmitButton>
          {mode === "create" ? (
            <PackagePlusIcon aria-hidden="true" />
          ) : (
            <SaveIcon aria-hidden="true" />
          )}
          {mode === "create" ? "เพิ่มสินค้า" : "บันทึก"}
        </SubmitButton>
        <LinkButton
          href={
            mode === "edit" && defaults.id
              ? `/products/${defaults.id}`
              : "/products"
          }
          variant="secondary"
        >
          ยกเลิก
        </LinkButton>
      </div>
    </ActionForm>
  );
}
