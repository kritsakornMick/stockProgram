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
import { createIssueAction } from "@/features/stock/actions";
import type { WarehouseOption } from "@/features/stock/queries";

// New goods issue. Everything except customer and warehouse can wait until the document is
// closed (the delivery document number and date are required only then).
export function IssueForm({
  customers,
  warehouses,
  defaultCustomerId = "",
}: {
  customers: CustomerOption[];
  warehouses: WarehouseOption[];
  defaultCustomerId?: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(createIssueAction, null);
  const key = useFormKey();
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    if (state.data?.id) router.replace(`/issues/${state.data.id}`);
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

      <FormSection title="ใบเบิก/ส่งสินค้าออก">
        <FormGrid>
          <FormField
            label="เจ้าของสินค้า"
            htmlFor="customerId"
            required
            error={fieldErrors?.customerId}
          >
            <NativeSelect
              id="customerId"
              name="customerId"
              defaultValue={defaultCustomerId}
            >
              <option value="">เลือกเจ้าของสินค้า</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            label="คลังที่เบิก"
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
        </FormGrid>
      </FormSection>

      <MoreFields
        hasError={Boolean(
          fieldErrors?.deliveryDocNo ||
          fieldErrors?.activityRef ||
          fieldErrors?.shipTo ||
          fieldErrors?.deliveredDate ||
          fieldErrors?.note,
        )}
      >
        <FormGrid>
          <FormField
            label="เลขที่เอกสารการส่ง (Delivery Doc)"
            htmlFor="deliveryDocNo"
            hint="ใส่ภายหลังได้ แต่ต้องมีก่อนปิดใบเบิก"
            error={fieldErrors?.deliveryDocNo}
          >
            <Input id="deliveryDocNo" name="deliveryDocNo" autoComplete="off" />
          </FormField>
          <FormField
            label="วันที่ส่ง"
            htmlFor="deliveredDate"
            error={fieldErrors?.deliveredDate}
            hint="ใส่ภายหลังได้ แต่ต้องมีก่อนปิดใบเบิก"
          >
            <Input id="deliveredDate" name="deliveredDate" type="date" />
          </FormField>
          <FormField
            label="กิจกรรม/แคมเปญ"
            htmlFor="activityRef"
            error={fieldErrors?.activityRef}
          >
            <Input id="activityRef" name="activityRef" autoComplete="off" />
          </FormField>
          <FormField
            label="ปลายทาง"
            htmlFor="shipTo"
            hint="ชื่อสถานที่หรือจุดส่ง เช่น Booth Pet Expo (ไม่ต้องใส่เบอร์โทรหรือที่อยู่ส่วนตัว)"
            error={fieldErrors?.shipTo}
          >
            <Input id="shipTo" name="shipTo" autoComplete="off" />
          </FormField>
        </FormGrid>
        <FormField label="หมายเหตุ" htmlFor="note" error={fieldErrors?.note}>
          <Input id="note" name="note" autoComplete="off" />
        </FormField>
      </MoreFields>

      <div>
        <SubmitButton>สร้างใบเบิก/ส่งสินค้าออก</SubmitButton>
      </div>
    </ActionForm>
  );
}
