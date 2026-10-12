// Thai labels of the order and return vocabulary (the status badges live in src/lib/status.ts).

export const RETURN_REASONS = [
  { value: "rts_undeliverable", label: "ส่งไม่สำเร็จ ตีกลับ (RTS)" },
  { value: "customer_return", label: "ผู้ซื้อส่งคืน" },
  { value: "damaged_in_transit", label: "เสียหายระหว่างขนส่ง" },
  { value: "other", label: "อื่นๆ" },
] as const;

export type ReturnReason = (typeof RETURN_REASONS)[number]["value"];

export function returnReasonLabel(value: string): string {
  return (
    RETURN_REASONS.find((reason) => reason.value === value)?.label ?? value
  );
}

export const RETURN_CONDITIONS = [
  { value: "good", label: "สภาพดี" },
  { value: "damaged", label: "ชำรุด" },
] as const;

export type ReturnCondition = (typeof RETURN_CONDITIONS)[number]["value"];

export function conditionLabel(value: string): string {
  return RETURN_CONDITIONS.find((item) => item.value === value)?.label ?? value;
}
