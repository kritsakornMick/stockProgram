"use server";

import { revalidatePath } from "next/cache";

import {
  createProductSchema,
  lotSchema,
  packSizeActiveSchema,
  packSizeSchema,
  productIdSchema,
  updateProductSchema,
} from "@/features/products/schemas";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Product catalogue. Staff and (MFA-verified) admins; writes use the user-scoped client so RLS
// applies. customer_id never changes after creation (the database raises CUSTOMER_LOCKED).

const STAFF = ["admin", "staff"] as const;

function revalidateProduct(id: string) {
  revalidatePath("/products");
  revalidatePath(`/products/${id}`);
  revalidatePath(`/products/${id}/edit`);
}

export async function createProductAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = createProductSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("id", value.customerId)
    .eq("is_active", true)
    .maybeSingle();
  if (!customer) {
    return {
      ok: false,
      fieldErrors: { customerId: "ไม่พบเจ้าของสินค้านี้ หรือถูกปิดใช้งานอยู่" },
    };
  }

  // A flag left at "default" is omitted, so the database fills it from the customer defaults.
  const { data, error } = await supabase
    .from("products")
    .insert({
      customer_id: value.customerId,
      sku: value.sku,
      name: value.name,
      description: value.description,
      unit: value.unit,
      barcode: value.barcode,
      reorder_point: value.reorderPoint,
      standard_cost:
        value.standardCost === null ? null : Number(value.standardCost),
      selling_price:
        value.sellingPrice === null ? null : Number(value.sellingPrice),
      ...(value.trackLots === null ? {} : { track_lots: value.trackLots }),
      ...(value.trackExpiry === null
        ? {}
        : { track_expiry: value.trackExpiry }),
      ...(value.trackSerial === null
        ? {}
        : { track_serial: value.trackSerial }),
    })
    .select("id")
    .single();
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? {
          ok: false,
          fieldErrors: { sku: "เจ้าของสินค้านี้มีรหัสสินค้านี้อยู่แล้ว" },
        }
      : failureFrom(mapped);
  }

  revalidatePath("/products");
  return { ok: true, message: "เพิ่มสินค้าเรียบร้อย", data: { id: data.id } };
}

export async function updateProductAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = updateProductSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const { id, ...value } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .update({
      sku: value.sku,
      name: value.name,
      description: value.description,
      unit: value.unit,
      barcode: value.barcode,
      reorder_point: value.reorderPoint,
      standard_cost:
        value.standardCost === null ? null : Number(value.standardCost),
      selling_price:
        value.sellingPrice === null ? null : Number(value.sellingPrice),
      ...(value.trackLots === null ? {} : { track_lots: value.trackLots }),
      ...(value.trackExpiry === null
        ? {}
        : { track_expiry: value.trackExpiry }),
      ...(value.trackSerial === null
        ? {}
        : { track_serial: value.trackSerial }),
    })
    .eq("id", id)
    .select("id");
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? {
          ok: false,
          fieldErrors: { sku: "เจ้าของสินค้านี้มีรหัสสินค้านี้อยู่แล้ว" },
        }
      : failureFrom(mapped);
  }
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidateProduct(id);
  return { ok: true, message: "บันทึกเรียบร้อย" };
}

async function setProductActive(
  formData: FormData,
  active: boolean,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = productIdSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("products")
    .update({ is_active: active })
    .eq("id", parsed.data.id)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidateProduct(parsed.data.id);
  return {
    ok: true,
    message: active ? "เปิดใช้งานสินค้าแล้ว" : "ปิดใช้งานสินค้าแล้ว",
  };
}

export async function deactivateProductAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setProductActive(formData, false);
}

export async function reactivateProductAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return setProductActive(formData, true);
}

// Adds a pack size, or updates it when the product already has that unit code.
export async function savePackSizeAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = packSizeSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("product_uoms")
    .select("id")
    .eq("product_id", value.productId)
    .eq("uom", value.uom)
    .maybeSingle();

  const fields = {
    label: value.label,
    qty_per_unit: value.qtyPerUnit,
    barcode: value.barcode,
    is_active: true,
  };
  const { error } = existing
    ? await supabase.from("product_uoms").update(fields).eq("id", existing.id)
    : await supabase
        .from("product_uoms")
        .insert({ product_id: value.productId, uom: value.uom, ...fields });
  if (error) return failureFrom(toActionError(error));

  revalidateProduct(value.productId);
  return {
    ok: true,
    message: existing ? "แก้ไขหน่วยบรรจุแล้ว" : "เพิ่มหน่วยบรรจุแล้ว",
  };
}

export async function setPackSizeActiveAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = packSizeActiveSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return failureFrom(actionError("VALIDATION_FAILED"));
  const active = formData.get("active") === "true";

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("product_uoms")
    .update({ is_active: active })
    .eq("id", parsed.data.id)
    .eq("product_id", parsed.data.productId)
    .select("id");
  if (error) return failureFrom(toActionError(error));
  if (data.length === 0) return failureFrom(actionError("NOT_FOUND"));

  revalidateProduct(parsed.data.productId);
  return {
    ok: true,
    message: active ? "เปิดใช้งานหน่วยบรรจุแล้ว" : "ปิดใช้งานหน่วยบรรจุแล้ว",
  };
}

export async function addLotAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = lotSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data: product } = await supabase
    .from("products")
    .select("track_lots, track_expiry")
    .eq("id", value.productId)
    .maybeSingle();
  if (!product) return failureFrom(actionError("NOT_FOUND"));
  if (!product.track_lots) {
    return failureFrom(actionError("VALIDATION_FAILED"));
  }
  if (product.track_expiry && !value.expiryDate) {
    return {
      ok: false,
      fieldErrors: { expiryDate: "สินค้านี้ติดตามวันหมดอายุ กรุณากรอก BBD" },
    };
  }

  const { error } = await supabase.from("lots").insert({
    product_id: value.productId,
    lot_no: value.lotNo,
    expiry_date: value.expiryDate,
  });
  if (error) {
    const mapped = toActionError(error);
    return mapped.code === "DUPLICATE_CODE"
      ? { ok: false, fieldErrors: { lotNo: "สินค้านี้มีเลขล็อตนี้อยู่แล้ว" } }
      : failureFrom(mapped);
  }

  revalidateProduct(value.productId);
  return { ok: true, message: "เพิ่มล็อตแล้ว" };
}
