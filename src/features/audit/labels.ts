// Thai names for the audit viewer. A table that is not listed shows its own name.

export const AUDIT_ACTIONS = [
  ["", "ทั้งหมด"],
  ["INSERT", "เพิ่ม"],
  ["UPDATE", "แก้ไข"],
  ["DELETE", "ลบ"],
  ["EXPORT", "ส่งออกรายงาน"],
] as const;

export type AuditAction = "INSERT" | "UPDATE" | "DELETE" | "EXPORT";

export function isAuditAction(value: string): value is AuditAction {
  return ["INSERT", "UPDATE", "DELETE", "EXPORT"].includes(value);
}

export function actionLabel(action: string): string {
  return AUDIT_ACTIONS.find(([value]) => value === action)?.[1] ?? action;
}

const TABLE_LABELS: Record<string, string> = {
  customers: "เจ้าของสินค้า",
  profiles: "ผู้ใช้",
  app_settings: "ตั้งค่า",
  warehouses: "คลัง",
  locations: "ตำแหน่ง",
  products: "สินค้า",
  lots: "ล็อต",
  product_uoms: "หน่วยบรรจุ",
  inbound_receipts: "ใบรับสินค้า",
  outbound_issues: "ใบเบิกสินค้า",
  stock_counts: "ใบนับสต็อก",
  rate_cards: "อัตราค่าบริการ",
  rate_card_lines: "รายการอัตราค่าบริการ",
  invoices: "ใบแจ้งค่าบริการ",
  invoice_adjustments: "รายการปรับปรุงใบแจ้ง",
  report: "ส่งออกรายงาน",
};

export function tableLabel(table: string): string {
  const label = TABLE_LABELS[table];
  return label ? `${label} (${table})` : table;
}
