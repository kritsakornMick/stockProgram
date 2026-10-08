"use client";

import { WrenchIcon } from "lucide-react";
import { useActionState, useState } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { revalueCostAction } from "@/features/stock/cost-actions";
import type { FormState } from "@/lib/form-state";

// "ปรับต้นทุน": only an admin with a verified second step sees it (the database checks again).
// The correction needs a reason and is kept as a record, never as an edit.
export function RevalueDialog({
  productId,
  lotId,
  lotLabel,
  currentAvg,
}: {
  productId: string;
  lotId: string | null;
  lotLabel: string;
  currentAvg: string;
}) {
  const [open, setOpen] = useState(false);
  // One key per opened dialog: a retry of the same form is the same request.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [state, formAction] = useActionState(
    async (previous: FormState, formData: FormData): Promise<FormState> => {
      const result = await revalueCostAction(previous, formData);
      if (result?.ok) {
        setOpen(false);
        setKey(crypto.randomUUID());
        if (result.message) toast.success(result.message);
      }
      return result;
    },
    null,
  );
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="secondary" />}>
        <WrenchIcon aria-hidden="true" />
        ปรับต้นทุน
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            ปรับต้นทุน {lotLabel}
          </DialogTitle>
          <DialogDescription className="text-base">
            ต้นทุนเฉลี่ยตอนนี้ {currentAvg} บาท/EA
            การปรับจะถูกบันทึกเป็นรายการใหม่ พร้อมเหตุผล
            แก้ไขหรือลบย้อนหลังไม่ได้
          </DialogDescription>
        </DialogHeader>
        <ActionForm action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="lotId" value={lotId ?? ""} />
          <input type="hidden" name="idempotencyKey" value={key} />
          {state?.ok === false && state.error ? (
            <FormMessage>{state.error}</FormMessage>
          ) : null}
          <FormField
            label="ต้นทุนใหม่ (บาท/EA)"
            htmlFor="reval-avg"
            required
            error={fieldErrors?.newAvg}
          >
            <Input
              id="reval-avg"
              name="newAvg"
              inputMode="decimal"
              className="text-right tabular-nums"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="เหตุผล"
            htmlFor="reval-reason"
            required
            hint="อย่างน้อย 5 ตัวอักษร เช่น แก้ตามใบกำกับภาษีฉบับจริง"
            error={fieldErrors?.reason}
          >
            <Input id="reval-reason" name="reason" autoComplete="off" />
          </FormField>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              ยกเลิก
            </Button>
            <SubmitButton>บันทึกการปรับต้นทุน</SubmitButton>
          </DialogFooter>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
