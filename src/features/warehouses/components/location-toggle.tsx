"use client";

import { ActionForm } from "@/components/action-form";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { SubmitButton } from "@/components/submit-button";
import {
  deactivateLocationAction,
  reactivateLocationAction,
} from "@/features/warehouses/actions";

// Deactivate / reactivate one location. Reversible, so no confirmation dialog. The receiving and
// damaged locations are protected by the database and shown without a button.
export function LocationToggle({
  id,
  warehouseId,
  isActive,
}: {
  id: string;
  warehouseId: string;
  isActive: boolean;
}) {
  const [state, formAction] = useActionState(
    isActive ? deactivateLocationAction : reactivateLocationAction,
    null,
  );

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
    if (state?.ok === false && state.error) toast.error(state.error);
  }, [state]);

  return (
    <ActionForm action={formAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="warehouseId" value={warehouseId} />
      <SubmitButton variant="secondary" size="sm" pendingLabel="กำลังบันทึก…">
        {isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"}
      </SubmitButton>
    </ActionForm>
  );
}
