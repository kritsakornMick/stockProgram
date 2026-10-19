import "server-only";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeFileRequest } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { ERROR_MESSAGES, toActionError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { deleteImage, photosEnabled, presignImage, putFile } from "@/lib/r2";
import {
  checkProofUpload,
  MAX_PROOF_BYTES,
  proofExtension,
  proofKeyBelongsTo,
} from "./proof-file";

export function proofFailure(status: number, error: string) {
  return NextResponse.json(
    { ok: false, error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function refreshProofs(id: string) {
  for (const path of [
    "/shipments",
    `/shipments/${id}`,
    "/portal",
    "/portal/shipment-lines",
    "/reports/shipment-lines",
  ])
    revalidatePath(path);
}

export async function uploadProof(request: Request, id: string) {
  const auth = await authorizeFileRequest(["admin", "staff"]);
  if (!auth.ok) return proofFailure(auth.status, auth.error.message);
  // A demo account is read-only: refuse before the file is stored in R2, so no object is left behind.
  if (auth.user.isDemo) return proofFailure(403, ERROR_MESSAGES.DEMO_READ_ONLY);
  if (!z.uuid().safeParse(id).success)
    return proofFailure(404, "ไม่พบรายการส่ง");
  if (!photosEnabled())
    return proofFailure(503, "ยังไม่ได้ตั้งค่า Cloudflare R2");
  if (
    Number(request.headers.get("content-length") ?? 0) >
    MAX_PROOF_BYTES + 64 * 1024
  )
    return proofFailure(413, "ไฟล์ใหญ่เกิน 5 MB");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return proofFailure(400, "ข้อมูลไม่ถูกต้อง");
  }
  const file = form.get("file");
  const input = z
    .object({ key: z.uuid(), note: z.string().trim().max(200) })
    .safeParse({
      key: form.get("idempotencyKey"),
      note: form.get("note") ?? "",
    });
  if (!input.success || !(file instanceof File))
    return proofFailure(400, "ข้อมูลหลักฐานไม่ถูกต้อง");
  if (file.size > MAX_PROOF_BYTES)
    return proofFailure(413, "ไฟล์ใหญ่เกิน 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkProofUpload({
    size: file.size,
    declaredType: file.type,
    bytes,
  });
  if (!checked.ok) return proofFailure(422, checked.error);
  const supabase = await createUserDb();
  const issue = await supabase
    .from("outbound_issues")
    .select("id, recipient_name, delivery_status")
    .eq("id", id)
    .maybeSingle();
  if (issue.error) return proofFailure(500, "อ่านรายการส่งไม่สำเร็จ");
  if (!issue.data?.recipient_name) return proofFailure(404, "ไม่พบรายการส่ง");

  // A random request UUID seeds a content-dependent UUID. Identical retries reuse the key;
  // changed bytes or notes get a different key and an RPC idempotency conflict. A retry cannot
  // overwrite an existing proof with different bytes or delete the earlier successful object.
  const digest = createHash("sha256")
    .update(JSON.stringify([input.data.key, checked.type, input.data.note]))
    .update(bytes)
    .digest("hex");
  const token = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const key = `shipments/${id}/${token}.${proofExtension(checked.type)}`;
  const existing = await supabase
    .from("shipment_proofs")
    .select("id")
    .eq("file_key", key)
    .maybeSingle();
  if (existing.error) return proofFailure(500, "อ่านหลักฐานไม่สำเร็จ");
  if (!existing.data && issue.data.delivery_status === "cancelled")
    return proofFailure(422, "รายการส่งถูกยกเลิกแล้ว");
  if (!existing.data) {
    try {
      if (!(await putFile(key, bytes, checked.type)))
        return proofFailure(503, "ยังไม่ได้ตั้งค่า Cloudflare R2");
    } catch (cause) {
      logger.error("shipments.proof_upload_failed", cause);
      return proofFailure(502, "อัปโหลดหลักฐานไม่สำเร็จ กรุณาลองใหม่");
    }
  }
  const { data, error } = await rpc(supabase, "add_shipment_proof", {
    p_issue_id: id,
    p_file_key: key,
    p_content_type: checked.type,
    p_size_bytes: bytes.length,
    p_note: input.data.note || null,
    p_idempotency_key: input.data.key,
  });
  if (error) {
    // A transport failure can follow a committed transaction. Check references before cleanup;
    // on a failed reference check leave the object intact, never break a saved proof.
    const referenced = await supabase
      .from("shipment_proofs")
      .select("id")
      .eq("file_key", key)
      .maybeSingle();
    if (!referenced.error && !referenced.data) {
      try {
        await deleteImage(key);
      } catch (cause) {
        logger.error("shipments.proof_cleanup_failed", cause);
      }
    }
    return proofFailure(422, toActionError(error).message);
  }
  const parsed = z.object({ proof_id: z.uuid() }).safeParse(data);
  if (!parsed.success) return proofFailure(500, "บันทึกหลักฐานไม่สำเร็จ");
  refreshProofs(id);
  return NextResponse.json(
    { ok: true, proofId: parsed.data.proof_id },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function openProof(id: string, proofId: string) {
  const auth = await authorizeFileRequest(["admin", "staff", "customer"]);
  if (!auth.ok) return proofFailure(auth.status, auth.error.message);
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(proofId).success)
    return proofFailure(404, "ไม่พบหลักฐาน");
  const supabase = await createUserDb();
  // User client and RLS: a customer can never sign a URL for another customer's proof.
  const { data, error } = await supabase
    .from("shipment_proofs")
    .select("file_key")
    .eq("id", proofId)
    .eq("issue_id", id)
    .maybeSingle();
  if (error) return proofFailure(500, "อ่านหลักฐานไม่สำเร็จ");
  if (!data || !proofKeyBelongsTo(data.file_key, id))
    return proofFailure(404, "ไม่พบหลักฐาน");
  try {
    const url = await presignImage(data.file_key);
    if (!url) return proofFailure(503, "ยังไม่ได้ตั้งค่า Cloudflare R2");
    return NextResponse.redirect(url, {
      status: 307,
      headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (cause) {
    logger.error("shipments.proof_sign_failed", cause);
    return proofFailure(502, "เปิดหลักฐานไม่สำเร็จ");
  }
}

export async function removeProof(
  request: Request,
  id: string,
  proofId: string,
) {
  const auth = await authorizeFileRequest(["admin", "staff"]);
  if (!auth.ok) return proofFailure(auth.status, auth.error.message);
  if (auth.user.isDemo) return proofFailure(403, ERROR_MESSAGES.DEMO_READ_ONLY);
  const key = request.headers.get("idempotency-key");
  if (
    !z.uuid().safeParse(id).success ||
    !z.uuid().safeParse(proofId).success ||
    !z.uuid().safeParse(key).success
  )
    return proofFailure(400, "ข้อมูลไม่ถูกต้อง");
  const supabase = await createUserDb();
  const existing = await supabase
    .from("shipment_proofs")
    .select("issue_id")
    .eq("id", proofId)
    .maybeSingle();
  if (existing.error) return proofFailure(500, "อ่านหลักฐานไม่สำเร็จ");
  if (existing.data && existing.data.issue_id !== id)
    return proofFailure(404, "ไม่พบหลักฐาน");
  const { data, error } = await rpc(supabase, "remove_shipment_proof", {
    p_proof_id: proofId,
    p_idempotency_key: key!,
  });
  if (error) return proofFailure(422, toActionError(error).message);
  const result = z.object({ file_key: z.string() }).safeParse(data);
  if (!result.success || !proofKeyBelongsTo(result.data.file_key, id))
    return proofFailure(404, "ไม่พบหลักฐาน");
  try {
    await deleteImage(result.data.file_key);
  } catch (cause) {
    logger.error("shipments.proof_delete_failed", cause);
    return proofFailure(502, "ลบไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง");
  }
  refreshProofs(id);
  return NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
