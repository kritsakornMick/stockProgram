import { logger } from "@/lib/logger";

// Registry of application error codes (docs/STANDARDS.md §5.11). Every code a database
// function raises (`raise exception ... message = 'CODE'`) must be listed here with a Thai message.
export const ERROR_MESSAGES = {
  CONSUMER_BATCH_CLOSED: "ชุดนำเข้านี้ปิดแล้ว กรุณาเริ่มชุดใหม่",
  CONSUMER_REVIEW_PENDING: "กรุณาตัดสินใจทุกรายการที่ต้องตรวจสอบก่อนยืนยัน",
  CONSUMER_DUPLICATE:
    "ข้อมูลติดต่อซ้ำกับสมาชิกเดิม กรุณาตรวจสอบและรวมรายการหรือข้าม",
  CONSUMER_CONFIRM_REQUIRED: "กรุณาพิมพ์รหัสแบรนด์ให้ตรงเพื่อยืนยันลบข้อมูล",
  CONSUMER_EXPORT_LIMIT:
    "ส่งออกได้ครั้งละไม่เกิน 50,000 สมาชิกหรือเส้นทาง กรุณาลดช่วงวันที่",
  PROOF_LIMIT: "แนบหลักฐานได้สูงสุด 5 ไฟล์ต่อรายการส่ง",
  FORBIDDEN: "คุณไม่มีสิทธิ์ทำรายการนี้",
  IDEMPOTENCY_CONFLICT:
    "รายการนี้ถูกส่งซ้ำด้วยข้อมูลที่ต่างกัน กรุณารีเฟรชหน้าแล้วลองใหม่",
  IMMUTABLE_RECORD: "ไม่สามารถแก้ไขหรือลบบันทึกนี้ได้",
  VALIDATION_FAILED: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง",
  NOT_FOUND: "ไม่พบข้อมูลที่ต้องการ",
  CUSTOMER_LOCKED: "ไม่สามารถย้ายสินค้าไปเจ้าของสินค้ารายอื่นได้",
  SERIAL_MODE_LOCKED:
    "เปลี่ยนการติดตาม Serial ไม่ได้ เพราะสินค้านี้มีสต็อกหรือประวัติ Serial แล้ว",
  SKU_EXISTS: "มีรหัสสินค้านี้อยู่ในระบบแล้ว",
  DUPLICATE_SKU_IN_FILE: "มีรหัสสินค้าซ้ำกันในไฟล์",
  CUSTOMER_INACTIVE: "เจ้าของสินค้ารายนี้ถูกปิดใช้งานอยู่",
  LOCATION_PROTECTED: "ไม่สามารถปิดหรือแก้ไขตำแหน่งรับเข้า/ชำรุดได้",
  LAST_ADMIN: "ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คน",
  SELF_CHANGE_FORBIDDEN: "ไม่สามารถปิดการใช้งานหรือลดสิทธิ์ของตัวเองได้",
  EMAIL_EXISTS: "อีเมลนี้มีบัญชีอยู่แล้ว",
  INVALID_CREDENTIALS: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
  ACCOUNT_DISABLED: "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน",
  DUPLICATE_CODE: "รหัสนี้ถูกใช้แล้ว กรุณาใช้รหัสอื่น",
  USER_SESSION_UPDATE_FAILED:
    "บันทึกสถานะผู้ใช้แล้ว แต่ยังปรับการเข้าสู่ระบบของผู้ใช้ไม่สำเร็จ กรุณากดเปิดใช้งานแล้วปิดใช้งานอีกครั้ง (หรือกลับกัน) เพื่อลองใหม่ ผู้ใช้ที่ถูกปิดจะเข้าใช้ข้อมูลไม่ได้อยู่แล้ว",
  DEADLOCK_RETRY: "ระบบกำลังประมวลผลรายการอื่นพร้อมกัน กรุณาลองใหม่อีกครั้ง",
  // stock, receiving, issuing (Phase 2)
  INSUFFICIENT_STOCK: "สต็อกไม่พอสำหรับรายการนี้",
  INVALID_QUANTITY:
    "จำนวนไม่ถูกต้อง ต้องเป็นจำนวนเต็มตั้งแต่ 1 และไม่เกิน 1,000,000 ชิ้น",
  UOM_NOT_FOUND: "ไม่พบหน่วยบรรจุนี้ของสินค้า",
  PRODUCT_INACTIVE: "สินค้านี้ถูกปิดใช้งานอยู่",
  PRODUCT_NOT_FOUND: "ไม่พบรหัสสินค้านี้ของเจ้าของสินค้ารายนี้",
  LOCATION_INACTIVE: "ตำแหน่งนี้ถูกปิดใช้งานอยู่",
  LOCATION_NOT_FOUND: "ไม่พบตำแหน่งนี้ในคลัง",
  WAREHOUSE_INACTIVE: "คลังนี้ถูกปิดใช้งานอยู่",
  LOT_REQUIRED: "สินค้านี้ต้องระบุเลขล็อต",
  EXPIRY_REQUIRED: "สินค้านี้ต้องระบุวันหมดอายุ (BBD)",
  LOT_EXPIRY_MISMATCH: "ล็อตนี้มีอยู่แล้วและมีวันหมดอายุไม่ตรงกับที่ระบุ",
  LOT_NOT_ALLOWED: "สินค้านี้ไม่ติดตามล็อตหรือวันหมดอายุ จึงระบุล็อตไม่ได้",
  LOT_NOT_FOUND: "ไม่พบล็อตนี้ของสินค้า",
  WRONG_CUSTOMER: "สินค้านี้ไม่ใช่ของเจ้าของสินค้าในเอกสารนี้",
  WRONG_WAREHOUSE: "ตำแหน่งนี้ไม่ได้อยู่ในคลังของเอกสารนี้",
  INVALID_LOCATION_KIND: "ตำแหน่งชนิดนี้ใช้กับรายการนี้ไม่ได้",
  RECEIPT_CLOSED: "ใบรับสินค้านี้ปิดแล้ว",
  RECEIPT_STARTED: "ใบรับนี้เริ่มรับสินค้าแล้ว จึงแก้รายการตาม Invoice ไม่ได้",
  RECEIPT_EMPTY: "ใบรับนี้ยังไม่มีรายการรับเข้า จึงปิดไม่ได้",
  DISCREPANCY_NOTE_REQUIRED:
    "จำนวนที่รับไม่ตรงกับ Invoice กรุณาใส่หมายเหตุอธิบายอย่างน้อย 5 ตัวอักษร",
  INVALID_DATE: "วันที่ไม่ถูกต้อง (วันที่รับต้องไม่เป็นวันในอนาคต)",
  ISSUE_CLOSED: "ใบเบิก/ส่งสินค้านี้ปิดแล้ว",
  ISSUE_EMPTY: "ใบเบิกนี้ยังไม่มีรายการ จึงปิดไม่ได้",
  DELIVERY_INFO_REQUIRED:
    "ต้องระบุวันที่ส่งและเลขที่เอกสารการส่ง (Delivery Doc) ก่อนปิดใบเบิก",
  FEFO_OVERRIDE_REASON_REQUIRED:
    "ล็อตที่เลือกไม่ใช่ล็อตที่หมดอายุก่อน กรุณาใส่เหตุผลอย่างน้อย 5 ตัวอักษร",
  LOT_EXPIRED:
    "ล็อตนี้หมดอายุแล้ว เบิกออกได้เฉพาะผู้ดูแลระบบที่ยืนยันตัวตนสองขั้นตอนและใส่เหตุผล",
  ALLOCATION_MISMATCH: "จำนวนที่เลือกจากแต่ละล็อตรวมกันไม่เท่ากับจำนวนที่เบิก",
  REASON_REQUIRED: "กรุณาใส่หมายเหตุอย่างน้อย 5 ตัวอักษร",
  ADJUSTMENT_REQUIRES_ADMIN:
    "การปรับยอดจำนวนนี้เกินเกณฑ์ ต้องให้ผู้ดูแลระบบ (ที่ยืนยันตัวตนสองขั้นตอน) เป็นผู้ทำรายการ",
  SAME_LOCATION: "ตำแหน่งต้นทางและปลายทางต้องไม่ใช่ที่เดียวกัน",
  SERIAL_COUNT_MISMATCH: "จำนวน Serial ไม่ตรงกับจำนวนชิ้นที่ระบุ",
  SERIAL_DUPLICATE_IN_REQUEST: "มี Serial ซ้ำกันในรายการที่ส่งมา",
  SERIAL_EXISTS: "มี Serial เหล่านี้อยู่ในระบบแล้ว",
  SERIAL_NOT_ALLOWED: "สินค้านี้ไม่ได้ติดตาม Serial",
  SERIAL_REQUIRED: "สินค้านี้ติดตาม Serial กรุณาระบุ Serial ให้ครบ",
  SERIAL_NOT_AT_LOCATION: "Serial เหล่านี้ไม่อยู่ในสต็อกที่ตำแหน่งนี้",
  RANGE_TOO_LARGE: "ช่วงวันที่ยาวเกินไป (ไม่เกิน 366 วัน)",
  EXPORT_TOO_LARGE:
    "ข้อมูลมากเกินไปสำหรับไฟล์เดียว (เกิน 50,000 แถว) กรุณาเลือกช่วงวันที่สั้นลง",
  // product cost (Phase 3b)
  INVALID_COST:
    "ต้นทุนไม่ถูกต้อง ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง",
  // barcodes, prices, quick receive (Phase 3b)
  BARCODE_TAKEN: "บาร์โค้ดนี้ถูกใช้กับสินค้าอื่นของเจ้าของสินค้ารายนี้แล้ว",
  BARCODE_ALREADY_SET:
    "สินค้านี้มีบาร์โค้ดอยู่แล้ว การเปลี่ยนต้องให้ผู้ดูแลระบบที่ยืนยันตัวตนสองขั้นตอนเป็นผู้ทำ",
  INVALID_PRICE:
    "ราคาไม่ถูกต้อง ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป ทศนิยมไม่เกิน 2 ตำแหน่ง",
  UNDO_EXPIRED:
    "ยกเลิกการรับได้ภายใน 10 นาทีเท่านั้น ถ้าเลยเวลาให้ใช้ปรับยอดตามปกติ",
  UNDO_NOT_ALLOWED:
    "ยกเลิกรายการนี้ไม่ได้ (ต้องเป็นรายการของคุณเองในใบรับด่วน และยังไม่ถูกยกเลิก)",
  // feature switches (Phase 3b)
  FEATURE_DISABLED:
    "ฟีเจอร์นี้ปิดใช้งานอยู่ (แอดมินเปิดได้ที่ ตั้งค่า > ฟีเจอร์ที่ใช้)",
  FEATURE_IN_USE:
    "ปิดฟีเจอร์นี้ไม่ได้ เพราะยังมีสินค้าที่ใช้ฟีเจอร์นี้และมีสต็อกอยู่",
  // admin MFA switch (owner decision 2026-10-13)
  MFA_FACTOR_REQUIRED:
    "เปิดบังคับ MFA ไม่ได้ เพราะบัญชีของคุณยังไม่ได้ตั้งค่า MFA ให้ตั้งค่าและยืนยันรหัสก่อน ไม่อย่างนั้นคุณจะเข้าระบบไม่ได้",
  // orders, picking, packing, shipping and returns (Phase 4)
  INVALID_STATUS_TRANSITION:
    "สถานะของออเดอร์ไม่อนุญาตให้ทำรายการนี้ (อาจมีคนอื่นเปลี่ยนสถานะไปแล้ว) กรุณารีเฟรชหน้า",
  INSUFFICIENT_AVAILABLE:
    "สินค้าพร้อมขายไม่พอ (สต็อกที่ยังไม่ถูกจองโดยออเดอร์อื่นและไม่หมดอายุ)",
  DUPLICATE_ORDER_NO: "ร้านนี้มีเลขที่ออเดอร์นี้อยู่แล้ว",
  OVER_PICK: "หยิบเกินจำนวนที่ออเดอร์ต้องการ",
  PICK_INCOMPLETE: "ยังหยิบสินค้าไม่ครบทุกรายการ จึงแพ็กไม่ได้",
  PICK_ALREADY_REVERSED: "รายการหยิบนี้ถูกคืนไปแล้ว",
  CARRIER_REQUIRED:
    "กรุณาเลือกขนส่งและกรอกเลขพัสดุ (ตัวอักษร ตัวเลข และขีดกลาง 3 ถึง 40 ตัว)",
  ORDER_NOT_SHIPPED: "รับคืนได้เฉพาะออเดอร์ที่ส่งแล้ว",
  RETURN_PRODUCT_NOT_IN_ORDER: "สินค้านี้ไม่อยู่ในออเดอร์ที่เลือก",
  RETURN_EXCEEDS_SHIPPED:
    "จำนวนรับคืนเกินจำนวนที่ส่งไป (หักจำนวนที่รับคืนไปแล้ว)",
  SERIAL_NOT_SHIPPED: "Serial เหล่านี้ยังไม่เคยถูกส่งออก จึงรับคืนไม่ได้",
  SERIAL_NOT_IN_ORDER: "Serial เหล่านี้ไม่ได้อยู่ในออเดอร์ที่เลือก",
  // stock counts (Phase 5)
  COUNT_ALREADY_OPEN:
    "มีใบนับสต็อกที่ยังไม่อนุมัติหรือยกเลิกครอบคลุมตำแหน่ง/สินค้าเดียวกันอยู่แล้ว",
  COUNT_NOT_OPEN: "ใบนับสต็อกนี้ปิดการนับแล้ว (ส่งแล้ว อนุมัติแล้ว หรือยกเลิก)",
  COUNT_NOT_SUBMITTED: "ใบนับสต็อกนี้ยังไม่ได้ส่งให้อนุมัติ หรืออนุมัติไปแล้ว",
  COUNT_FINISHED: "ใบนับสต็อกนี้อนุมัติหรือยกเลิกไปแล้ว",
  COUNT_OUT_OF_SCOPE: "ตำแหน่งหรือสินค้านี้ไม่อยู่ในขอบเขตของใบนับสต็อกนี้",
  COUNT_SERIAL_UNSUPPORTED:
    "สินค้าที่ติดตาม Serial ยังนับจากหน้านี้ไม่ได้ ให้ตรวจ Serial แยกและใช้ปรับยอด",
  UNCOUNTED_LINES:
    "ยังมีสต็อกในขอบเขตที่ไม่ได้นับ กรุณานับให้ครบ หรือยืนยันว่าไม่มีของ (นับเป็น 0)",
  COUNT_EMPTY: "ใบนับสต็อกนี้ยังไม่มีรายการที่นับ จึงส่งไม่ได้",
  COUNT_CONFLICT:
    "อนุมัติไม่ได้ เพราะสต็อกเปลี่ยนไปหลังนับ ทำให้ยอดปรับติดลบ กรุณายกเลิกแล้วนับรายการนี้ใหม่",
  // service billing (Phase 5)
  INVOICE_FINALIZED:
    "เดือนนี้ออกใบแจ้งค่าบริการไปแล้ว ต้องยกเลิกใบเดิมก่อนจึงจะสร้างใหม่ได้",
  INVOICE_NOT_DRAFT:
    "ใบแจ้งค่าบริการนี้ไม่ใช่ฉบับร่าง จึงแก้ไขหรือคำนวณใหม่ไม่ได้",
  INVOICE_NOT_FINALIZED: "ยกเลิกได้เฉพาะใบแจ้งค่าบริการที่ออกแล้ว",
  PERIOD_NOT_CLOSED:
    "เดือนนี้ยังไม่สิ้นสุด ออกใบแจ้งจริงไม่ได้ (ดูตัวอย่างฉบับร่างได้)",
  PERIOD_NOT_STARTED: "ยังไม่ถึงเดือนนี้ สร้างใบแจ้งค่าบริการล่วงหน้าไม่ได้",
  INVOICE_STALE:
    "ฉบับร่างนี้สร้างก่อนสิ้นเดือน หรือข้อมูลบริษัท/อัตราภาษีเปลี่ยนไปแล้ว กรุณาสร้างฉบับร่างใหม่ก่อนออกใบแจ้ง",
  INVOICE_NEGATIVE: "ยอดรวมค่าบริการติดลบไม่ได้ กรุณาตรวจรายการปรับปรุง",
  RATE_CARD_IN_USE:
    "แก้อัตราของวันที่นี้ไม่ได้ เพราะมีใบแจ้งที่ออกแล้วของเดือนนั้นหรือหลังจากนั้น ให้เพิ่มอัตราใหม่ที่เริ่มวันถัดไปแทน",
  // shipments: goods out with a recipient and a delivery status (simple flow)
  SHIPMENT_INVALID_TRANSITION:
    "เปลี่ยนสถานะการส่งเป็นสถานะนี้ไม่ได้ (อาจมีคนอื่นเปลี่ยนไปแล้ว) กรุณารีเฟรชหน้า",
  SHIPMENT_UNDO_EXPIRED:
    "ย้อนสถานะกลับเป็น จัดส่งแล้ว ได้ภายในวันที่เปลี่ยนสถานะเท่านั้น",
  SHIPMENT_NOT_PENDING: "ยกเลิกได้เฉพาะรายการที่ยังเป็น รอส่ง",
  SKU_NOT_FOUND: "ไม่พบรหัสสินค้านี้ของเจ้าของสินค้ารายนี้",
  TRACKING_ALREADY_USED:
    "เลขพัสดุนี้ถูกใช้กับรายการส่งอื่นแล้ว กรุณาตรวจเลขที่สแกน",
  // read-only demo accounts
  DEMO_READ_ONLY: "โหมดตัวอย่าง ดูได้อย่างเดียว ไม่สามารถบันทึกหรือแก้ไขข้อมูล",
  UNKNOWN: "เกิดข้อผิดพลาด กรุณาลองใหม่",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

// detail is set only for codes whose database detail is safe and useful to show (see DETAIL_CODES).
export type ActionError = { code: ErrorCode; message: string; detail?: string };

export type ActionResult<T> =
  { ok: true; data: T } | { ok: false; error: ActionError };

// Codes whose database detail (row numbers, SKUs) is shown to the user. Other details may hold
// internal context and are dropped.
const DETAIL_CODES: readonly ErrorCode[] = [
  "VALIDATION_FAILED",
  "DUPLICATE_SKU_IN_FILE",
  "SKU_EXISTS",
  "PRODUCT_NOT_FOUND",
  "LOCATION_NOT_FOUND",
  "SERIAL_EXISTS",
  "SERIAL_NOT_AT_LOCATION",
  "SERIAL_DUPLICATE_IN_REQUEST",
  "BARCODE_TAKEN",
  "FEATURE_IN_USE",
  "DUPLICATE_ORDER_NO",
  "OVER_PICK",
  "PICK_INCOMPLETE",
  "RETURN_EXCEEDS_SHIPPED",
  "RETURN_PRODUCT_NOT_IN_ORDER",
  "SERIAL_NOT_SHIPPED",
  "SERIAL_NOT_IN_ORDER",
  "PRODUCT_INACTIVE",
  "COUNT_ALREADY_OPEN",
  "UNCOUNTED_LINES",
  "TRACKING_ALREADY_USED",
];

// A detail that starts with "row N" names the row of an import or expected list that failed.
// It holds a SKU, lot number or location code only, so it is always safe to show.
function isRowDetail(details: string): boolean {
  return /^row [0-9]+/.test(details);
}

// INSUFFICIENT_STOCK carries JSON; the UI shows what is available.
function insufficientStockDetail(details: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(details);
    if (typeof parsed === "object" && parsed !== null) {
      const { on_hand: onHand, requested } = parsed as {
        on_hand?: unknown;
        requested?: unknown;
      };
      if (typeof onHand === "number" && typeof requested === "number") {
        return `ต้องการ ${requested.toLocaleString("th-TH")} คงเหลือ ${onHand.toLocaleString("th-TH")}`;
      }
    }
  } catch {
    // not JSON: no detail
  }
  return undefined;
}

// INSUFFICIENT_AVAILABLE carries a JSON list of { sku, requested, available }; the UI shows each
// short product (at most five, then "and N more").
function insufficientAvailableDetail(details: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(details);
    if (!Array.isArray(parsed)) return undefined;
    const lines: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const { sku, requested, available } = item as {
        sku?: unknown;
        requested?: unknown;
        available?: unknown;
      };
      if (
        typeof sku === "string" &&
        typeof requested === "number" &&
        typeof available === "number"
      ) {
        lines.push(
          `${sku}: ต้องการ ${requested.toLocaleString("th-TH")} พร้อมขาย ${available.toLocaleString("th-TH")}`,
        );
      }
    }
    if (lines.length === 0) return undefined;
    const shown = lines.slice(0, 5).join(" · ");
    return lines.length > 5
      ? `${shown} และอีก ${lines.length - 5} รายการ`
      : shown;
  } catch {
    return undefined;
  }
}

// COUNT_CONFLICT carries a JSON list of { sku, location, lot_no, on_hand, delta }: the lines whose
// difference cannot be applied because the stock is lower now.
function countConflictDetail(details: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(details);
    if (!Array.isArray(parsed)) return undefined;
    const lines: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const { sku, location, lot_no, on_hand, delta } = item as {
        sku?: unknown;
        location?: unknown;
        lot_no?: unknown;
        on_hand?: unknown;
        delta?: unknown;
      };
      if (
        typeof sku === "string" &&
        typeof location === "string" &&
        typeof on_hand === "number" &&
        typeof delta === "number"
      ) {
        const lot = typeof lot_no === "string" ? ` ล็อต ${lot_no}` : "";
        lines.push(
          `${sku}${lot} @ ${location}: ตอนนี้มี ${on_hand.toLocaleString("th-TH")} ต้องปรับ ${delta.toLocaleString("th-TH")}`,
        );
      }
    }
    if (lines.length === 0) return undefined;
    const shown = lines.slice(0, 5).join(" · ");
    return lines.length > 5
      ? `${shown} และอีก ${lines.length - 5} รายการ`
      : shown;
  } catch {
    return undefined;
  }
}

function isErrorCode(value: string): value is ErrorCode {
  // hasOwn, not `in`: a message like "constructor" must not match an inherited property.
  return Object.hasOwn(ERROR_MESSAGES, value);
}

export function actionError(code: ErrorCode): ActionError {
  return { code, message: ERROR_MESSAGES[code] };
}

// Maps an error from Postgres / PostgREST to a safe, Thai ActionError. A database function
// raises its code as the error message, so a message equal to a known code is mapped to it.
// Anything else becomes UNKNOWN; the raw error never reaches the UI. The server log gets the
// name, SQLSTATE and message only (never details, hints or request data, which may hold
// personal data).
export function toActionError(error: unknown): ActionError {
  if (typeof error === "object" && error !== null) {
    const { message, details } = error as {
      message?: unknown;
      details?: unknown;
    };
    if (
      typeof message === "string" &&
      isErrorCode(message) &&
      message !== "UNKNOWN"
    ) {
      const result = actionError(message);
      if (typeof details === "string") {
        if (message === "INSUFFICIENT_STOCK" && isRowDetail(details)) {
          // a shipment import names the row where the stock runs out
          result.detail = details;
        } else if (message === "INSUFFICIENT_STOCK") {
          const text = insufficientStockDetail(details);
          if (text) result.detail = text;
        } else if (message === "COUNT_CONFLICT") {
          const text = countConflictDetail(details);
          if (text) result.detail = text;
        } else if (message === "INSUFFICIENT_AVAILABLE") {
          const text = insufficientAvailableDetail(details);
          if (text) result.detail = text;
        } else if (DETAIL_CODES.includes(message) || isRowDetail(details)) {
          result.detail = details;
        }
      }
      return result;
    }
  }

  // Constraint violations that reach the app are mapped by SQLSTATE, never by message.
  if (typeof error === "object" && error !== null) {
    const { code } = error as { code?: unknown };
    // 40P01 deadlock detected, 40001 serialization failure: nothing was saved, retrying is safe.
    if (code === "40P01" || code === "40001") {
      return actionError("DEADLOCK_RETRY");
    }
    if (code === "23505") return actionError("DUPLICATE_CODE");
    if (code === "23514") return actionError("VALIDATION_FAILED");
  }

  logger.error("action.unknown_error", error);
  return actionError("UNKNOWN");
}
