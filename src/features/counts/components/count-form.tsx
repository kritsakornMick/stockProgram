"use client";

import { ClipboardCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import {
  CheckboxField,
  FormField,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { createCountAction } from "@/features/counts/actions";
import { useFormKey } from "@/features/stock/hooks";
import { cn } from "@/lib/utils";

type Option = { id: string; label: string };

const SCOPES = [
  {
    value: "all",
    label: "นับทั้งคลัง",
    hint: "ทุกตำแหน่งและทุกสินค้าในคลัง (ไม่รวมสินค้าที่ติดตาม Serial)",
  },
  {
    value: "locations",
    label: "นับเฉพาะตำแหน่ง",
    hint: "นับเป็นรอบ: ใส่รหัสตำแหน่งที่จะนับ",
  },
  {
    value: "products",
    label: "นับเฉพาะสินค้า",
    hint: "นับเป็นรอบ: เลือกเจ้าของสินค้าแล้วใส่รหัสสินค้า",
  },
] as const;

// The form of a new stock count: warehouse, scope (all, some locations, some products) and the
// blind switch. Locations and SKUs are typed as codes (one per line); the server turns them into
// ids and says which code it did not find.
export function CountForm({
  warehouses,
  customers,
}: {
  warehouses: Option[];
  customers: Option[];
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(createCountAction, null);
  const key = useFormKey();
  const [scope, setScope] = useState<(typeof SCOPES)[number]["value"]>("all");
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (state.data?.id) router.replace(`/counts/${state.data.id}`);
  }, [state, router]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
      data-testid="count-form"
    >
      {state?.ok === false && state.error ? (
        <FormMessage>
          {state.error}
          {state.detail ? ` (${state.detail})` : ""}
        </FormMessage>
      ) : null}
      <input
        type="hidden"
        name="idempotencyKey"
        value={key}
        suppressHydrationWarning
      />

      <FormSection title="นับที่ไหน">
        <FormField
          label="คลัง"
          htmlFor="warehouseId"
          required
          error={fieldErrors?.warehouseId}
        >
          <NativeSelect
            id="warehouseId"
            name="warehouseId"
            defaultValue={warehouses[0]?.id ?? ""}
          >
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-base font-semibold">ขอบเขตการนับ</legend>
          {SCOPES.map((option) => (
            <label
              key={option.value}
              className={cn(
                "flex min-h-12 cursor-pointer items-start gap-3 rounded-md border bg-card px-3 py-2",
                scope === option.value
                  ? "border-primary bg-primary-soft"
                  : "border-border",
              )}
            >
              <input
                type="radio"
                name="scopeType"
                value={option.value}
                checked={scope === option.value}
                onChange={() => setScope(option.value)}
                className="mt-1 size-5 accent-foreground"
                data-testid={`scope-${option.value}`}
              />
              <span className="flex flex-col">
                <span className="text-base font-semibold">{option.label}</span>
                <span className="text-sm text-muted-foreground">
                  {option.hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        {scope === "locations" ? (
          <FormField
            label="รหัสตำแหน่งที่จะนับ"
            htmlFor="locationCodes"
            required
            hint="บรรทัดละ 1 ตำแหน่ง หรือคั่นด้วย , เช่น A-01-01, A-01-02"
            error={fieldErrors?.locationCodes}
          >
            <textarea
              id="locationCodes"
              name="locationCodes"
              rows={4}
              className="w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 font-mono text-base uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              autoComplete="off"
            />
          </FormField>
        ) : null}

        {scope === "products" ? (
          <>
            <FormField
              label="เจ้าของสินค้า"
              htmlFor="customerId"
              required
              error={fieldErrors?.customerId}
            >
              <NativeSelect id="customerId" name="customerId" defaultValue="">
                <option value="">เลือกเจ้าของสินค้า</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField
              label="รหัสสินค้าที่จะนับ"
              htmlFor="skus"
              required
              hint="บรรทัดละ 1 รหัส หรือคั่นด้วย ,"
              error={fieldErrors?.skus}
            >
              <textarea
                id="skus"
                name="skus"
                rows={4}
                className="w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 font-mono text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                autoComplete="off"
              />
            </FormField>
          </>
        ) : null}
      </FormSection>

      <FormSection title="วิธีนับ">
        <CheckboxField
          id="blind"
          name="blind"
          label="นับแบบปิดยอด (แนะนำ)"
          hint="หน้านับจะไม่แสดงยอดในระบบ ผู้นับต้องนับของจริง ไม่ใช่ดูตัวเลขแล้วกรอกตาม"
          defaultChecked
        />
        <FormField
          label="หมายเหตุ"
          htmlFor="note"
          error={fieldErrors?.note}
          hint="ไม่บังคับ เช่น นับประจำสัปดาห์โซน A"
        >
          <Input id="note" name="note" autoComplete="off" />
        </FormField>
      </FormSection>

      <div>
        <SubmitButton data-testid="count-create">
          <ClipboardCheckIcon aria-hidden="true" />
          เริ่มนับสต็อก
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
