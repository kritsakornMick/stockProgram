"use client";

import { SaveIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import {
  FormField,
  FormGrid,
  FormMessage,
  FormSection,
} from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { saveRateCardAction } from "@/features/billing/actions";
import { useFormKey } from "@/features/stock/hooks";
import { ACTIVITIES, previewRateCard } from "@/lib/billing";
import { formatAmount } from "@/lib/money";

// The form that adds a rate card (or replaces the placeholder one): the date from which it applies,
// one price per activity (empty = not charged) and an example month priced with the typed rates, so
// the admin sees what the numbers mean before saving. The example is arithmetic on decimal text;
// the real invoice is computed by the database.
export function RateCardForm({
  customerId,
  defaults,
  defaultDate,
}: {
  customerId: string;
  defaults: Record<string, string>;
  defaultDate: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(saveRateCardAction, null);
  const key = useFormKey();
  const [rates, setRates] = useState<Record<string, string>>(defaults);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;
  const preview = previewRateCard(rates);

  useEffect(() => {
    if (!state?.ok) return;
    if (state.message) toast.success(state.message);
    router.refresh();
  }, [state, router]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-4xl flex-col gap-4"
      noValidate
      data-testid="rate-card-form"
    >
      {state?.ok === false && state.error ? (
        <FormMessage>
          {state.error}
          {state.detail ? ` (${state.detail})` : ""}
        </FormMessage>
      ) : null}
      <input type="hidden" name="customerId" value={customerId} />
      <input
        type="hidden"
        name="idempotencyKey"
        value={key}
        suppressHydrationWarning
      />

      <FormSection title="เพิ่มอัตราค่าบริการใหม่">
        <FormGrid>
          <FormField
            label="ใช้ตั้งแต่วันที่"
            htmlFor="effectiveFrom"
            required
            hint="อัตราเดิมยังใช้กับวันก่อนหน้านี้ (ใบแจ้งที่ออกแล้วไม่เปลี่ยน) ถ้าใส่วันเดียวกับอัตราเดิมที่ยังไม่ได้ใช้ออกใบแจ้ง จะแทนที่อัตราเดิม"
            error={fieldErrors?.effectiveFrom}
          >
            <Input
              id="effectiveFrom"
              name="effectiveFrom"
              type="date"
              defaultValue={defaultDate}
              data-testid="rate-effective-from"
            />
          </FormField>
          <FormField label="หมายเหตุ" htmlFor="note" error={fieldErrors?.note}>
            <Input id="note" name="note" autoComplete="off" />
          </FormField>
        </FormGrid>
        <FormGrid>
          {ACTIVITIES.map((activity) => (
            <FormField
              key={activity.key}
              label={`${activity.label} (บาท ${activity.unit})`}
              htmlFor={`rate_${activity.key}`}
              hint={activity.hint}
              error={fieldErrors?.[`rate_${activity.key}`]}
            >
              <Input
                id={`rate_${activity.key}`}
                name={`rate_${activity.key}`}
                inputMode="decimal"
                value={rates[activity.key] ?? ""}
                onChange={(event) =>
                  setRates((current) => ({
                    ...current,
                    [activity.key]: event.target.value,
                  }))
                }
                autoComplete="off"
                data-testid={`rate-${activity.key}`}
              />
            </FormField>
          ))}
        </FormGrid>
        <p className="text-sm text-muted-foreground">
          ช่องว่าง = ไม่คิดค่าบริการข้อนั้น
        </p>
      </FormSection>

      <section
        className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
        data-testid="rate-preview"
      >
        <h2 className="text-lg font-semibold">ตัวอย่างการคำนวณ (เดือนสมมติ)</h2>
        {preview.rows.length === 0 ? (
          <p className="text-base text-muted-foreground">
            ใส่ราคาด้านบนเพื่อดูตัวอย่าง
          </p>
        ) : (
          <ul className="flex flex-col gap-1 text-base">
            {preview.rows.map((row) => (
              <li
                key={row.key}
                className="flex flex-wrap justify-between gap-2"
              >
                <span>
                  {row.label}: {row.text} × {row.unitPrice}
                </span>
                <span className="font-semibold tabular-nums">
                  {formatAmount(row.amount)} บาท
                </span>
              </li>
            ))}
            {preview.topUp !== "0.00" ? (
              <li className="flex flex-wrap justify-between gap-2">
                <span>เพิ่มให้ครบค่าบริการขั้นต่ำ</span>
                <span className="font-semibold tabular-nums">
                  {formatAmount(preview.topUp)} บาท
                </span>
              </li>
            ) : null}
            <li className="flex flex-wrap justify-between gap-2 border-t border-border pt-1 text-lg font-bold">
              <span>รวมก่อน VAT</span>
              <span className="tabular-nums" data-testid="rate-preview-total">
                {formatAmount(preview.subtotal)} บาท
              </span>
            </li>
          </ul>
        )}
      </section>

      <div>
        <SubmitButton data-testid="rate-save">
          <SaveIcon aria-hidden="true" />
          บันทึกอัตราค่าบริการ
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
