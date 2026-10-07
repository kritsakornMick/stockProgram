import { logger } from "@/lib/logger";

// Registry of application error codes (docs/STANDARDS.md §5.11). Every code a database
// function raises (`raise exception ... message = 'CODE'`) must be listed here with a Thai message.
export const ERROR_MESSAGES = {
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
];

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
      if (typeof details === "string" && DETAIL_CODES.includes(message)) {
        result.detail = details;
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
