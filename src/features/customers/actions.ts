"use server";

import { revalidatePath } from "next/cache";

import {
  createCustomerSchema,
  customerIdSchema,
  updateCustomerSchema,
} from "@/features/customers/schemas";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Customer (merchant) management. Writes use the user-scoped client, so the RLS rule "admin with
// an MFA-verified session" is enforced by the database as well.

export async function createCustomerAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = createCustomerSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .insert({
      code: value.code,
      name: value.name,
      contact_name: value.contactName,
      phone: value.phone,
      email: value.email,
      address: value.address,
      default_track_lots: value.defaultTrackLots,
      default_track_expiry: value.defaultTrackExpiry,
      default_track_serial: value.defaultTrackSerial,
    })
    .select("id")
    .single();
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? { ok: false, fieldErrors: { code: mapped.message } }
      : failureFrom(mapped);
  }

  revalidatePath("/admin/customers");
  return {
    ok: true,
    message: "สร้างเจ้าของสินค้าเรียบร้อย",
    data: { id: data.id },
  };
}

export async function updateCustomerAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = updateCustomerSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .update({
      name: value.name,
      contact_name: value.contactName,
      phone: value.phone,
      email: value.email,
      address: value.address,
      default_track_lots: value.defaultTrackLots,
      default_track_expiry: value.defaultTrackExpiry,
      default_track_serial: value.defaultTrackSerial,
    })
    .eq("id", value.id)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${value.id}`);
  return { ok: true, message: "บันทึกเรียบร้อย" };
}

async function setActive(
  formData: FormData,
  active: boolean,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = customerIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customers")
    .update({ is_active: active })
    .eq("id", parsed.data.id)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${parsed.data.id}`);
  return {
    ok: true,
    message: active
      ? "เปิดใช้งานเจ้าของสินค้าแล้ว"
      : "ปิดใช้งานเจ้าของสินค้าแล้ว",
  };
}

export async function deactivateCustomerAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setActive(formData, false);
}

export async function reactivateCustomerAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setActive(formData, true);
}
