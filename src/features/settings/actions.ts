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
import { createClient } from "@/lib/supabase/server";
import { checkbox, nonNegativeInt } from "@/lib/zod-helpers";

const settingsSchema = z.object({
  adjustAdminThreshold: nonNegativeInt(
    "จำนวนที่ต้องให้แอดมินอนุมัติ",
    1_000_000,
  ),
  serialDefaultNewProducts: checkbox,
});

// App settings. Admin only; the database allows updates only for an MFA-verified admin.
export async function updateSettingsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = settingsSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const updates = [
    { key: "adjust_admin_threshold", value: parsed.data.adjustAdminThreshold },
    {
      key: "serial_default_new_products",
      value: parsed.data.serialDefaultNewProducts,
    },
  ];
  for (const update of updates) {
    const { error } = await supabase
      .from("app_settings")
      .update({ value: update.value })
      .eq("key", update.key);
    if (error) return failureFrom(toActionError(error));
  }

  revalidatePath("/admin/settings");
  return { ok: true, message: "บันทึกการตั้งค่าเรียบร้อย" };
}
