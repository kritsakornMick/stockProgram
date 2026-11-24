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
import { FEATURE_DEFINITIONS } from "@/lib/features";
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

// The admin MFA switch (owner decision 2026-10-13). authorizeAction(["admin"], { mfa: true })
// asks for an aal2 session only while the switch is on, so turning it OFF needs aal2 and turning
// it ON does not. The database refuses turning it ON when the acting admin has no verified
// factor (MFA_FACTOR_REQUIRED) because they would lock themselves out. The change is written to
// the audit log by the audit trigger on app_settings.
const adminMfaSchema = z.object({ adminMfaRequired: checkbox });

export async function updateAdminMfaAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = adminMfaSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("app_settings")
    .update({ value: parsed.data.adminMfaRequired })
    .eq("key", "admin_mfa_required");
  if (error) return failureFrom(toActionError(error));

  // Every screen reads the switch on each request.
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: parsed.data.adminMfaRequired
      ? "เปิดบังคับแอดมินยืนยันตัวตน 2 ขั้นตอนแล้ว"
      : "ปิดการบังคับแอดมินยืนยันตัวตน 2 ขั้นตอนแล้ว",
  };
}

// The feature switches ("ฟีเจอร์ที่ใช้", docs/phase-3b F10). Admin with a verified second step only
// (the database checks that too). Turning lots or serials off while products that use them still
// have stock is refused by the database (FEATURE_IN_USE, with the number of products).
const featuresSchema = z.object({
  lots: checkbox,
  serials: checkbox,
  invoiceReceiving: checkbox,
  portal: checkbox,
  orders: checkbox,
  counts: checkbox,
  billing: checkbox,
  packSizes: checkbox,
  advancedTools: checkbox,
  consumers: checkbox,
});

export async function updateFeaturesAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = featuresSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const supabase = await createClient();
  for (const definition of FEATURE_DEFINITIONS) {
    const { error } = await supabase
      .from("app_settings")
      .update({ value: parsed.data[definition.key] })
      .eq("key", definition.setting);
    if (error) {
      const mapped = toActionError(error);
      return failureFrom({
        ...mapped,
        detail:
          mapped.code === "FEATURE_IN_USE" && mapped.detail
            ? `${definition.label}: ${mapped.detail} รายการ`
            : mapped.detail,
      });
    }
  }

  // The menu and the screens read the switches on every request.
  revalidatePath("/", "layout");
  return { ok: true, message: "บันทึกฟีเจอร์ที่ใช้เรียบร้อย" };
}
