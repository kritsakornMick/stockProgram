"use client";

import { ActionForm } from "@/components/action-form";
import { PlusIcon } from "lucide-react";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { addLotAction } from "@/features/products/actions";

export function AddLotForm({
  productId,
  trackExpiry,
}: {
  productId: string;
  trackExpiry: boolean;
}) {
  const [state, formAction] = useActionState(addLotAction, null);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  return (
    <ActionForm
      action={formAction}
      key={state?.ok ? "saved" : "editing"}
      className="flex flex-col gap-3"
      noValidate
    >
      <input type="hidden" name="productId" value={productId} />
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="เลขล็อต"
          htmlFor="lotNo"
          required
          error={fieldErrors?.lotNo}
        >
          <Input
            id="lotNo"
            name="lotNo"
            className="font-mono"
            autoComplete="off"
          />
        </FormField>
        <FormField
          label="BBD / วันหมดอายุ"
          htmlFor="expiryDate"
          required={trackExpiry}
          error={fieldErrors?.expiryDate}
        >
          <Input id="expiryDate" name="expiryDate" type="date" />
        </FormField>
      </div>
      <div>
        <SubmitButton variant="secondary">
          <PlusIcon aria-hidden="true" />
          เพิ่มล็อต
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
