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
  UNKNOWN: "เกิดข้อผิดพลาด กรุณาลองใหม่",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

export type ActionError = { code: ErrorCode; message: string };

export type ActionResult<T> =
  { ok: true; data: T } | { ok: false; error: ActionError };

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
    const { message } = error as { message?: unknown };
    if (
      typeof message === "string" &&
      isErrorCode(message) &&
      message !== "UNKNOWN"
    ) {
      return actionError(message);
    }
  }

  logger.error("action.unknown_error", error);
  return actionError("UNKNOWN");
}
