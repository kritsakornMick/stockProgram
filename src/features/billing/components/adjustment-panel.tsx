"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addAdjustmentAction,
  removeAdjustmentAction,
} from "@/features/billing/actions";
import type { InvoiceAdjustment } from "@/features/billing/types";
import { useRequestKey } from "@/features/stock/hooks";
import type { ActionError } from "@/lib/errors";
import { formatAmount, formatUnitCost } from "@/lib/money";

// Manual charges on a draft (labels, EMS ... not automated yet). Each is a line of the invoice; a
// negative price is a credit. An inline panel, no modal. The database checks everything again.
export function AdjustmentPanel({
  invoiceId,
  adjustments,
}: {
  invoiceId: string;
  adjustments: InvoiceAdjustment[];
}) {
  const router = useRouter();
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const add = useRequestKey();
  const remove = useRequestKey();

  async function submit() {
    setBusy(true);
    setError(null);
    const request = { invoiceId, description, quantity, unitPrice, reason };
    const result = await addAdjustmentAction({
      ...request,
      idempotencyKey: add.keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    add.done();
    setDescription("");
    setQuantity("1");
    setUnitPrice("");
    setReason("");
    toast.success("เพิ่มรายการปรับปรุงแล้ว");
    router.refresh();
  }

  async function removeOne(adjustmentId: string) {
    setBusy(true);
    setError(null);
    const result = await removeAdjustmentAction(
      {
        adjustmentId,
        idempotencyKey: remove.keyFor(`remove:${adjustmentId}`),
      },
      invoiceId,
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    remove.done();
    toast.success("ลบรายการปรับปรุงแล้ว");
    router.refresh();
  }

  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
      data-testid="adjustment-panel"
    >
      <div>
        <h2 className="text-xl font-semibold">รายการปรับปรุง (เพิ่มเอง)</h2>
        <p className="text-base text-muted-foreground">
          ใช้กับค่าบริการที่ระบบยังไม่คิดให้อัตโนมัติ เช่น ค่าฉลาก ค่า EMS
          ใส่ราคาติดลบถ้าเป็นส่วนลด เพิ่มได้เฉพาะตอนเป็นฉบับร่าง
        </p>
      </div>
      {error ? (
        <FormMessage>
          {error.message}
          {error.detail ? ` (${error.detail})` : ""}
        </FormMessage>
      ) : null}
      {adjustments.length > 0 ? (
        <ul className="flex flex-col gap-2" data-testid="adjustment-list">
          {adjustments.map((adjustment) => (
            <li
              key={adjustment.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
              data-testid="adjustment-item"
            >
              <div className="min-w-0">
                <p className="text-base font-semibold">
                  {adjustment.description}
                </p>
                <p className="text-[14px] text-muted-foreground">
                  {adjustment.quantity.toLocaleString("th-TH")} ×{" "}
                  {formatUnitCost(adjustment.unitPrice)} ={" "}
                  {formatAmount(adjustment.amount)} บาท · {adjustment.reason}
                </p>
              </div>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => void removeOne(adjustment.id)}
              >
                <Trash2Icon aria-hidden="true" />
                ลบ
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void submit();
        }}
      >
        <FormField label="รายการ" htmlFor="adj-description" required>
          <Input
            id="adj-description"
            data-testid="adj-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField label="จำนวน" htmlFor="adj-quantity" required>
          <Input
            id="adj-quantity"
            data-testid="adj-quantity"
            inputMode="decimal"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField
          label="ราคาต่อหน่วย (บาท)"
          htmlFor="adj-price"
          required
          hint="ติดลบ = ส่วนลด"
        >
          <Input
            id="adj-price"
            data-testid="adj-price"
            inputMode="decimal"
            value={unitPrice}
            onChange={(event) => setUnitPrice(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <FormField
          label="เหตุผล"
          htmlFor="adj-reason"
          required
          hint="อย่างน้อย 5 ตัวอักษร บันทึกในประวัติการแก้ไข"
          className="md:col-span-2"
        >
          <Input
            id="adj-reason"
            data-testid="adj-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            autoComplete="off"
          />
        </FormField>
        <div className="flex items-end">
          <Button
            type="submit"
            variant="secondary"
            disabled={busy}
            data-testid="adj-add"
          >
            <PlusIcon aria-hidden="true" />
            เพิ่มรายการ
          </Button>
        </div>
      </form>
    </section>
  );
}
