"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth";
import { toActionError } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { COST_PATTERN } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import { rpc } from "@/lib/supabase/rpc";
import { requiredText, uuid } from "@/lib/zod-helpers";

// An admin corrects the average cost of one cost pool (product, lot), with a reason. The
// correction is an append-only record in the database; the RPC accepts only an admin whose
// session passed the MFA step, whatever this action says.
const revalueSchema = z.object({
  productId: uuid,
  lotId: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : null))
    .pipe(uuid.nullable()),
  newAvg: z
    .string()
    .trim()
    .regex(COST_PATTERN, "ต้นทุนต้องเป็นตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง"),
  reason: requiredText(500, "เหตุผล").refine(
    (value) => value.length >= 5,
    "กรุณาใส่เหตุผลอย่างน้อย 5 ตัวอักษร",
  ),
  idempotencyKey: uuid,
});

export async function revalueCostAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = revalueSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { error } = await rpc(supabase, "revalue_cost_pool", {
    p_product_id: value.productId,
    p_lot_id: value.lotId,
    p_new_avg: Number(value.newAvg),
    p_reason: value.reason,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "REASON_REQUIRED"
      ? { ok: false, fieldErrors: { reason: mapped.message } }
      : failureFrom(mapped);
  }

  revalidatePath(`/products/${value.productId}`);
  revalidatePath("/stock");
  revalidatePath("/dashboard");
  return { ok: true, message: "ปรับต้นทุนแล้ว" };
}
