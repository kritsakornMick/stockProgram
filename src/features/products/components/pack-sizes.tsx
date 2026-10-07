"use client";

import { ActionForm } from "@/components/action-form";
import { PlusIcon } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { StatusBadge } from "@/components/status-badge";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FormState } from "@/lib/form-state";
import {
  savePackSizeAction,
  setPackSizeActiveAction,
} from "@/features/products/actions";

export type PackSizeRow = {
  id: string;
  uom: string;
  label: string;
  qty_per_unit: number;
  barcode: string | null;
  is_active: boolean;
};

function ToggleButton({
  productId,
  row,
}: {
  productId: string;
  row: PackSizeRow;
}) {
  const [state, formAction] = useActionState(setPackSizeActiveAction, null);
  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
    if (state?.ok === false && state.error) toast.error(state.error);
  }, [state]);
  return (
    <ActionForm action={formAction}>
      <input type="hidden" name="id" value={row.id} />
      <input type="hidden" name="productId" value={productId} />
      <input
        type="hidden"
        name="active"
        value={row.is_active ? "false" : "true"}
      />
      <SubmitButton variant="secondary" size="sm">
        {row.is_active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
      </SubmitButton>
    </ActionForm>
  );
}

// "ขนาดบรรจุ": the base unit stays EA; a pack size says how many base units one case holds.
// Receiving "3 ลัง + 5 EA" is converted to base units, nothing is stored in a pack unit.
export function PackSizes({
  productId,
  baseUnit,
  rows,
}: {
  productId: string;
  baseUnit: string;
  rows: PackSizeRow[];
}) {
  const [form, setForm] = useState({
    uom: "",
    label: "",
    qty: "",
    barcode: "",
  });
  const [state, formAction] = useActionState(
    async (previous: FormState, formData: FormData): Promise<FormState> => {
      const result = await savePackSizeAction(previous, formData);
      if (result?.ok) {
        if (result.message) toast.success(result.message);
        setForm({ uom: "", label: "", qty: "", barcode: "" });
      }
      return result;
    },
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  const update = (key: keyof typeof form) => (value: string) =>
    setForm((previous) => ({ ...previous, [key]: value }));

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 ? (
        <p className="text-base text-muted-foreground">
          ยังไม่มีหน่วยบรรจุ (รับเข้าเป็น {baseUnit} เท่านั้น)
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li
              key={row.id}
              data-testid="pack-size-row"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card p-3"
            >
              <span className="text-base">
                <span className="font-mono font-semibold">{row.uom}</span>{" "}
                {row.label} = {row.qty_per_unit.toLocaleString("th-TH")}{" "}
                {baseUnit}
                {row.barcode ? (
                  <span className="ml-2 font-mono text-[13px] text-muted-foreground">
                    {row.barcode}
                  </span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <StatusBadge status={row.is_active ? "active" : "inactive"} />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setForm({
                      uom: row.uom,
                      label: row.label,
                      qty: String(row.qty_per_unit),
                      barcode: row.barcode ?? "",
                    })
                  }
                >
                  แก้ไข
                </Button>
                <ToggleButton productId={productId} row={row} />
              </span>
            </li>
          ))}
        </ul>
      )}

      <ActionForm
        action={formAction}
        className="flex flex-col gap-3 rounded-md border border-border bg-card p-4"
        noValidate
      >
        <h3 className="text-lg font-semibold">เพิ่มหรือแก้ไขหน่วยบรรจุ</h3>
        <input type="hidden" name="productId" value={productId} />
        {state?.ok === false && state.error ? (
          <FormMessage>{state.error}</FormMessage>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FormField
            label="รหัสหน่วย"
            htmlFor="pack-uom"
            hint="เช่น CS"
            error={fieldErrors?.uom}
          >
            <Input
              id="pack-uom"
              name="uom"
              value={form.uom}
              onChange={(event) => update("uom")(event.target.value)}
              className="font-mono uppercase"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="ชื่อหน่วย"
            htmlFor="pack-label"
            hint="เช่น ลัง"
            error={fieldErrors?.label}
          >
            <Input
              id="pack-label"
              name="label"
              value={form.label}
              onChange={(event) => update("label")(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <FormField
            label={`จำนวน ${baseUnit} ต่อหน่วย`}
            htmlFor="pack-qty"
            error={fieldErrors?.qtyPerUnit}
          >
            <Input
              id="pack-qty"
              name="qtyPerUnit"
              inputMode="numeric"
              value={form.qty}
              onChange={(event) => update("qty")(event.target.value)}
            />
          </FormField>
          <FormField
            label="บาร์โค้ดลัง (ถ้ามี)"
            htmlFor="pack-barcode"
            error={fieldErrors?.barcode}
          >
            <Input
              id="pack-barcode"
              name="barcode"
              inputMode="numeric"
              value={form.barcode}
              onChange={(event) => update("barcode")(event.target.value)}
              className="font-mono"
            />
          </FormField>
        </div>
        <div>
          <SubmitButton variant="secondary">
            <PlusIcon aria-hidden="true" />
            บันทึกหน่วยบรรจุ
          </SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}
