"use server";

import { revalidatePath } from "next/cache";

import {
  addLocationSchema,
  bulkLocationFormSchema,
  createWarehouseSchema,
  locationIdSchema,
  updateWarehouseSchema,
  warehouseIdSchema,
} from "@/features/warehouses/schemas";
import {
  bulkLocationSchema,
  generateLocationCodes,
} from "@/features/warehouses/location-codes";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Warehouses and locations. Admin only; writes use the user-scoped client so the database
// enforces "admin with an MFA-verified session" as well.

export async function createWarehouseAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = createWarehouseSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("warehouses")
    .insert(parsed.data)
    .select("id")
    .single();
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? { ok: false, fieldErrors: { code: mapped.message } }
      : failureFrom(mapped);
  }

  revalidatePath("/admin/warehouses");
  return { ok: true, message: "สร้างคลังเรียบร้อย", data: { id: data.id } };
}

export async function updateWarehouseAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = updateWarehouseSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("warehouses")
    .update({ name: parsed.data.name, address: parsed.data.address })
    .eq("id", parsed.data.id)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidatePath("/admin/warehouses");
  revalidatePath(`/admin/warehouses/${parsed.data.id}`);
  return { ok: true, message: "บันทึกเรียบร้อย" };
}

async function setWarehouseActive(
  formData: FormData,
  active: boolean,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = warehouseIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("warehouses")
    .update({ is_active: active })
    .eq("id", parsed.data.id)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidatePath("/admin/warehouses");
  revalidatePath(`/admin/warehouses/${parsed.data.id}`);
  return {
    ok: true,
    message: active ? "เปิดใช้งานคลังแล้ว" : "ปิดใช้งานคลังแล้ว",
  };
}

export async function deactivateWarehouseAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setWarehouseActive(formData, false);
}

export async function reactivateWarehouseAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setWarehouseActive(formData, true);
}

export async function addLocationAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = addLocationSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("locations").insert({
    warehouse_id: parsed.data.warehouseId,
    code: parsed.data.code,
    kind: parsed.data.kind,
  });
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? { ok: false, fieldErrors: { code: "มีตำแหน่งรหัสนี้ในคลังนี้แล้ว" } }
      : failureFrom(mapped);
  }

  revalidatePath(`/admin/warehouses/${parsed.data.warehouseId}`);
  return { ok: true, message: `เพิ่มตำแหน่ง ${parsed.data.code} แล้ว` };
}

// Creates zone x rows x levels locations in one go. Codes that already exist in the warehouse
// are skipped (reported in the message), so running the same range twice is harmless.
export async function bulkAddLocationsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const object = formDataToObject(formData);
  const warehouse = bulkLocationFormSchema.safeParse(object);
  if (!warehouse.success) return failureFrom(actionError("VALIDATION_FAILED"));
  const range = bulkLocationSchema.safeParse(object);
  if (!range.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(range.error) };
  }

  const codes = generateLocationCodes(range.data);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("locations")
    .upsert(
      codes.map((code) => ({
        warehouse_id: warehouse.data.warehouseId,
        code,
        kind: "storage" as const,
      })),
      { onConflict: "warehouse_id,code", ignoreDuplicates: true },
    )
    .select("id");
  if (error) return failureFrom(toActionError(error));

  revalidatePath(`/admin/warehouses/${warehouse.data.warehouseId}`);
  const created = data.length;
  const skipped = codes.length - created;
  return {
    ok: true,
    message:
      skipped > 0
        ? `สร้าง ${created} ตำแหน่ง (ข้าม ${skipped} ตำแหน่งที่มีอยู่แล้ว)`
        : `สร้าง ${created} ตำแหน่งเรียบร้อย`,
  };
}

async function setLocationActive(
  formData: FormData,
  active: boolean,
): Promise<FormState> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = locationIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  // The database refuses to deactivate the receiving/damaged locations (LOCATION_PROTECTED).
  const { data, error } = await supabase
    .from("locations")
    .update({ is_active: active })
    .eq("id", parsed.data.id)
    .eq("warehouse_id", parsed.data.warehouseId)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidatePath(`/admin/warehouses/${parsed.data.warehouseId}`);
  return {
    ok: true,
    message: active ? "เปิดใช้งานตำแหน่งแล้ว" : "ปิดใช้งานตำแหน่งแล้ว",
  };
}

export async function deactivateLocationAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setLocationActive(formData, false);
}

export async function reactivateLocationAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setLocationActive(formData, true);
}
