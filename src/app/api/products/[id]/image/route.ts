import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authorizeAction } from "@/lib/auth";
import { createUserDb } from "@/lib/db/server";
import { ERROR_MESSAGES } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  MAX_IMAGE_BYTES,
  checkImageUpload,
  isProductImageKey,
  productImageKey,
} from "@/lib/product-image";
import { deleteImage, photosEnabled, presignImage, putImage } from "@/lib/r2";

// The photo of one product: POST stores a new one (replacing the old), DELETE removes it. Staff
// only. The browser has already compressed the picture; the server still checks the size, the
// declared type and the real type of the file, and builds the key itself: nothing in the key comes
// from the browser except the product id of the address, which must be a product the caller can see.

type Context = { params: Promise<{ id: string }> };

const NOT_SET_UP = "ยังไม่ได้ตั้งค่าที่เก็บรูป (Cloudflare R2)";

function fail(status: number, error: string) {
  return NextResponse.json({ ok: false, error }, { status });
}

async function readProduct(id: string) {
  const supabase = await createUserDb();
  const { data, error } = await supabase
    .from("products")
    .select("id, image_key")
    .eq("id", id)
    .maybeSingle();
  if (error) logger.error("products.image_read_failed", error);
  return { supabase, product: data };
}

function revalidateProduct(id: string) {
  for (const path of [
    "/products",
    `/products/${id}`,
    "/receiving/quick",
    "/shipments",
  ]) {
    revalidatePath(path);
  }
}

// Removing the old object must never fail the request: the new photo is already saved.
async function dropOldImage(key: string | null, except: string | null) {
  if (!key || key === except || !isProductImageKey(key)) return;
  try {
    await deleteImage(key);
  } catch (cause) {
    logger.error("products.image_delete_failed", cause);
  }
}

export async function POST(request: Request, context: Context) {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return fail(403, auth.error.message);
  // A demo account is read-only: refuse before anything is uploaded, so no object is left behind.
  if (auth.data.isDemo) return fail(403, ERROR_MESSAGES.DEMO_READ_ONLY);
  if (!photosEnabled()) return fail(503, NOT_SET_UP);

  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return fail(404, "ไม่พบสินค้า");

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES + 64 * 1024)
    return fail(413, "รูปใหญ่เกิน 2 MB");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "ข้อมูลไม่ถูกต้อง");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, "ไม่พบไฟล์รูป");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkImageUpload({
    size: file.size,
    declaredType: file.type,
    bytes,
  });
  if (!checked.ok) return fail(422, checked.error);

  const { supabase, product } = await readProduct(id);
  if (!product) return fail(404, "ไม่พบสินค้า");

  const key = productImageKey(id, randomUUID(), checked.type);
  try {
    await putImage(key, bytes, checked.type);
  } catch (cause) {
    logger.error("products.image_upload_failed", cause);
    return fail(502, "อัปโหลดรูปไม่สำเร็จ กรุณาลองใหม่");
  }
  const { error } = await supabase
    .from("products")
    .update({ image_key: key })
    .eq("id", id);
  if (error) {
    logger.error("products.image_save_failed", error);
    // The object is not referenced by any product: remove it.
    await dropOldImage(key, null);
    return fail(422, "บันทึกรูปไม่สำเร็จ");
  }
  await dropOldImage(product.image_key, key);
  revalidateProduct(id);
  let imageUrl: string | null = null;
  try {
    imageUrl = await presignImage(key);
  } catch (cause) {
    logger.error("products.image_sign_failed", cause);
  }
  return NextResponse.json({ ok: true, imageUrl });
}

export async function DELETE(_request: Request, context: Context) {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return fail(403, auth.error.message);
  if (auth.data.isDemo) return fail(403, ERROR_MESSAGES.DEMO_READ_ONLY);

  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return fail(404, "ไม่พบสินค้า");
  const { supabase, product } = await readProduct(id);
  if (!product) return fail(404, "ไม่พบสินค้า");
  if (product.image_key === null) return NextResponse.json({ ok: true });

  const { error } = await supabase
    .from("products")
    .update({ image_key: null })
    .eq("id", id);
  if (error) {
    logger.error("products.image_clear_failed", error);
    return fail(422, "ลบรูปไม่สำเร็จ");
  }
  await dropOldImage(product.image_key, null);
  revalidateProduct(id);
  return NextResponse.json({ ok: true });
}
