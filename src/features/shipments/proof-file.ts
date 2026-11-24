import { sniffImageType } from "@/lib/product-image";

export const MAX_PROOF_BYTES = 5 * 1024 * 1024;
export const PROOF_TYPES = [
  "image/webp",
  "image/jpeg",
  "application/pdf",
] as const;
export type ProofType = (typeof PROOF_TYPES)[number];
export const PROOF_KEY =
  /^shipments\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|jpg|pdf)$/;

export function proofExtension(type: ProofType): "webp" | "jpg" | "pdf" {
  return type === "application/pdf"
    ? "pdf"
    : type === "image/webp"
      ? "webp"
      : "jpg";
}

export function proofKeyBelongsTo(key: string, issueId: string): boolean {
  return PROOF_KEY.test(key) && key.startsWith(`shipments/${issueId}/`);
}

export function checkProofUpload(input: {
  size: number;
  declaredType: string;
  bytes: Uint8Array;
}): { ok: true; type: ProofType } | { ok: false; error: string } {
  if (
    !Number.isInteger(input.size) ||
    input.size < 1 ||
    input.size !== input.bytes.length
  )
    return { ok: false, error: "ไฟล์ว่างเปล่าหรือขนาดไม่ถูกต้อง" };
  if (input.size > MAX_PROOF_BYTES)
    return { ok: false, error: "ไฟล์ใหญ่เกิน 5 MB" };
  const pdf =
    input.bytes.length >= 5 &&
    [37, 80, 68, 70, 45].every((byte, index) => input.bytes[index] === byte);
  const type = pdf ? "application/pdf" : sniffImageType(input.bytes);
  if (!type || type !== input.declaredType)
    return {
      ok: false,
      error: "รองรับเฉพาะไฟล์ WebP, JPEG หรือ PDF ที่ถูกต้อง",
    };
  return { ok: true, type };
}

export type ProofItem = {
  id: string;
  contentType: string;
  note: string | null;
  createdAt: string;
};
