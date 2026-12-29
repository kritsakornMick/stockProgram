import { logger } from "@/lib/logger";

// Turns an error of the database into one Thai sentence for the screen. The functions and triggers in
// db/migrations raise a code as the message and put { line, code, ... } in the detail. Anything not
// listed here is logged and shown as a general failure, so no technical text reaches a user.

export type Result<T = object> =
  ({ ok: true } & T) | { ok: false; error: string };

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "คุณไม่มีสิทธิ์ทำรายการนี้",
  INVALID: "ข้อมูลไม่ครบหรือไม่ถูกต้อง",
  NOTE_REQUIRED: "กรุณาใส่เหตุผลที่ปรับยอด",
  KEY_REUSED: "รายการนี้บันทึกไปแล้ว กรุณาเปิดหน้านี้ใหม่",
  PRODUCT_NOT_FOUND: "ไม่พบสินค้านี้",
  PRODUCT_CLOSED: "สินค้านี้ปิดใช้งานอยู่ รับเข้าไม่ได้",
  UNIT_NOT_SET: "สินค้านี้ยังไม่ได้ตั้งจำนวนชิ้นต่อหน่วยที่เลือก",
  INVALID_QTY: "จำนวนไม่ถูกต้อง",
  EXPIRY_REQUIRED: "กรุณาใส่วันหมดอายุ",
  STALE: "มีคนรับหรือเบิกสินค้านี้ระหว่างที่คุณนับ กรุณานับใหม่",
  NO_CHANGE: "ยอดที่นับตรงกับในระบบอยู่แล้ว ไม่มีอะไรต้องปรับ",
  PACKS_NOT_ALLOWED: "หัวข้อนี้นับเป็นชิ้นอย่างเดียว ใส่ลังหรือแพ็คไม่ได้",
  CODE_TAKEN: "รหัสหรือบาร์โค้ดนี้ซ้ำกับสินค้าอื่น",
  HAS_STOCK: "ยังมีของในสต็อก จึงเปลี่ยนการเก็บวันหมดอายุไม่ได้",
  HAS_STOCK_CLOSE: "ยังมีของในสต็อก จึงปิดใช้งานไม่ได้",
  LAST_ADMIN: "ต้องมีผู้ดูแลระบบที่ใช้งานได้อย่างน้อย 1 คน",
};

const DUPLICATES: Record<string, string> = {
  products_code_key: "รหัสสินค้านี้มีอยู่แล้ว",
  products_barcode_key: "บาร์โค้ดนี้มีอยู่แล้ว",
  app_users_username_key: "ชื่อผู้ใช้นี้มีอยู่แล้ว",
};

export const GENERAL_ERROR = "ทำรายการไม่สำเร็จ กรุณาลองใหม่";

type DbError = {
  code?: string;
  message?: string;
  detail?: string;
  constraint?: string;
};

export function errorMessage(error: unknown): string {
  const db = (error ?? {}) as DbError;
  if (db.code === "23505" && db.constraint && DUPLICATES[db.constraint]) {
    return DUPLICATES[db.constraint] as string;
  }
  const known = db.message === "NOT_ENOUGH" || MESSAGES[db.message ?? ""];
  if (db.code !== "P0001" || !known) {
    logger.error("db.unexpected", error);
    return GENERAL_ERROR;
  }

  let detail: {
    line?: number;
    code?: string;
    have?: number;
    expired?: number;
  } = {};
  try {
    detail = JSON.parse(db.detail ?? "{}");
  } catch {
    // No detail: the message alone is enough.
  }
  const text =
    db.message === "NOT_ENOUGH"
      ? `ของไม่พอ เบิกได้อีก ${(detail.have ?? 0).toLocaleString("th-TH")} ชิ้น` +
        (detail.expired
          ? ` (มีของหมดอายุแล้วอีก ${detail.expired.toLocaleString("th-TH")} ชิ้น ถ้าจะเบิกของหมดอายุ ให้เลือกวันหมดอายุนั้นเอง)`
          : "")
      : (MESSAGES[db.message ?? ""] as string);
  if (!detail.line) return text;
  return `แถวที่ ${detail.line}${detail.code ? ` (${detail.code})` : ""}: ${text}`;
}
