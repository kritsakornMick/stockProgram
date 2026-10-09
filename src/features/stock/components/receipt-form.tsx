"use client";

import { ActionForm } from "@/components/action-form";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
  NativeSelect,
} from "@/components/form-controls";
import { MoreFields } from "@/components/more-fields";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import type { CustomerOption } from "@/features/customers/queries";
import { useFormKey } from "@/features/stock/hooks";
import { createReceiptAction } from "@/features/stock/actions";
import type { WarehouseOption } from "@/features/stock/queries";

// New goods receipt: owner of the goods, warehouse, the owner's invoice number, the activity /
// campaign, the receiving date and a note. The idempotency key is made when the form is first
// shown, so a double click or a retry never creates a second receipt.
export function ReceiptForm({
  customers,
  warehouses,
  today,
}: {
  customers: CustomerOption[];
  warehouses: WarehouseOption[];
  today: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(createReceiptAction, null);
  const key = useFormKey();
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (state.data?.id) router.replace(`/receiving/${state.data.id}`);
  }, [state, router]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <input
        type="hidden"
        name="idempotencyKey"
        value={key}
        readOnly
        suppressHydrationWarning
      />

      <FormSection title="ใบรับสินค้า">
        <FormGrid>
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
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            label="คลังที่รับเข้า"
            htmlFor="warehouseId"
            required
            error={fieldErrors?.warehouseId}
          >
            <NativeSelect
              id="warehouseId"
              name="warehouseId"
              defaultValue={warehouses.length === 1 ? warehouses[0]?.id : ""}
            >
              <option value="">เลือกคลัง</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} · {warehouse.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            label="เลขที่ Invoice เจ้าของสินค้า"
            htmlFor="supplierInvoiceNo"
            hint="เลขที่ใน Invoice ที่เจ้าของสินค้าส่งมาพร้อมของ"
            error={fieldErrors?.supplierInvoiceNo}
            className="md:col-span-2"
          >
            <Input
              id="supplierInvoiceNo"
              name="supplierInvoiceNo"
              autoComplete="off"
            />
          </FormField>
        </FormGrid>
      </FormSection>

      <MoreFields
        hasError={Boolean(
          fieldErrors?.activityRef ||
          fieldErrors?.receivedDate ||
          fieldErrors?.note,
        )}
      >
        <FormGrid>
          <FormField
            label="กิจกรรม/แคมเปญ"
            htmlFor="activityRef"
            hint="ข้อความอิสระ เช่น Pet Expo 2026"
            error={fieldErrors?.activityRef}
          >
            <Input id="activityRef" name="activityRef" autoComplete="off" />
          </FormField>
          <FormField
            label="วันที่รับ"
            htmlFor="receivedDate"
            error={fieldErrors?.receivedDate}
            hint="ไม่ใส่ = วันนี้ ห้ามเป็นวันในอนาคต"
          >
            <Input
              id="receivedDate"
              name="receivedDate"
              type="date"
              max={today}
            />
          </FormField>
        </FormGrid>
        <FormField label="หมายเหตุ" htmlFor="note" error={fieldErrors?.note}>
          <Input id="note" name="note" autoComplete="off" />
        </FormField>
      </MoreFields>

      <div>
        <SubmitButton>สร้างใบรับสินค้า</SubmitButton>
      </div>
    </ActionForm>
  );
}
