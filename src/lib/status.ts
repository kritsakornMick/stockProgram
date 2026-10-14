import {
  AlertCircleIcon,
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  CircleOffIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  ClockIcon,
  GiftIcon,
  HandIcon,
  InboxIcon,
  LayersIcon,
  PackageIcon,
  SendIcon,
  TruckIcon,
  Undo2Icon,
  XCircleIcon,
  type LucideIcon,
} from "lucide-react";

// The single status map (docs/DESIGN.md §2). Every status is icon + Thai label + color:
// never color alone. Components use these tokens through StatusBadge.
export type StatusTone =
  | "neutral"
  | "active"
  | "charcoal"
  | "success"
  | "success-soft"
  | "danger-soft"
  | "danger"
  | "warning-soft"
  | "info-soft";

export type StatusDefinition = {
  label: string;
  tone: StatusTone;
  icon: LucideIcon;
};

export const STATUS_MAP = {
  // orders
  "order.pending": { label: "รอดำเนินการ", tone: "neutral", icon: ClockIcon },
  "order.picking": { label: "กำลังหยิบ", tone: "active", icon: HandIcon },
  "order.packed": { label: "แพ็กแล้ว", tone: "charcoal", icon: PackageIcon },
  "order.shipped": { label: "ส่งแล้ว", tone: "success", icon: TruckIcon },
  "order.cancelled": {
    label: "ยกเลิก",
    tone: "danger-soft",
    icon: XCircleIcon,
  },
  // shipments (the simple flow): รอส่ง, ส่งแล้ว, ถึงแล้ว, ตีกลับ, ยกเลิก
  "shipment.pending": {
    label: "รอส่ง",
    tone: "warning-soft",
    icon: ClockIcon,
  },
  "shipment.shipped": {
    label: "ส่งแล้ว",
    tone: "info-soft",
    icon: TruckIcon,
  },
  "shipment.delivered": {
    label: "ถึงแล้ว",
    tone: "success",
    icon: CheckCircle2Icon,
  },
  "shipment.returned": {
    label: "ตีกลับ",
    tone: "danger-soft",
    icon: Undo2Icon,
  },
  "shipment.cancelled": {
    label: "ยกเลิก",
    tone: "neutral",
    icon: XCircleIcon,
  },
  // flags
  overdue: { label: "เกินกำหนด", tone: "danger", icon: AlertTriangleIcon },
  "low-stock": {
    label: "ใกล้หมด",
    tone: "warning-soft",
    icon: AlertCircleIcon,
  },
  // goods receipts
  "receipt.open": {
    label: "เปิดอยู่",
    tone: "warning-soft",
    icon: ClipboardListIcon,
  },
  "receipt.closed": {
    label: "ปิดแล้ว",
    tone: "neutral",
    icon: ClipboardCheckIcon,
  },
  // receipt reconciliation (expected on the invoice against received)
  "recon.ok": { label: "ตรงกัน", tone: "success", icon: CheckCircle2Icon },
  "recon.short": { label: "ขาด", tone: "danger-soft", icon: AlertTriangleIcon },
  "recon.over": {
    label: "เกิน",
    tone: "warning-soft",
    icon: AlertTriangleIcon,
  },
  "recon.unexpected": {
    label: "ไม่อยู่ในรายการ",
    tone: "warning-soft",
    icon: AlertCircleIcon,
  },
  "recon.bbd_mismatch": {
    label: "BBD ไม่ตรง",
    tone: "danger-soft",
    icon: AlertTriangleIcon,
  },
  // goods issues
  "issue.open": {
    label: "เปิดอยู่",
    tone: "warning-soft",
    icon: ClipboardListIcon,
  },
  "issue.closed": {
    label: "ปิดแล้ว",
    tone: "neutral",
    icon: ClipboardCheckIcon,
  },
  // stock counts (Phase 5)
  "count.open": { label: "กำลังนับ", tone: "active", icon: ClipboardListIcon },
  "count.submitted": {
    label: "รออนุมัติ",
    tone: "warning-soft",
    icon: ClockIcon,
  },
  "count.approved": {
    label: "อนุมัติแล้ว",
    tone: "success",
    icon: CheckCircle2Icon,
  },
  "count.cancelled": {
    label: "ยกเลิก",
    tone: "danger-soft",
    icon: XCircleIcon,
  },
  // invoices (Phase 5)
  "invoice.draft": {
    label: "ฉบับร่าง",
    tone: "warning-soft",
    icon: ClipboardListIcon,
  },
  "invoice.finalized": {
    label: "ออกใบแจ้งแล้ว",
    tone: "success",
    icon: CheckCircle2Icon,
  },
  "invoice.void": {
    label: "ยกเลิกใบแจ้ง",
    tone: "danger-soft",
    icon: XCircleIcon,
  },
  // best-before state of a lot
  "expiry.expired": {
    label: "หมดอายุแล้ว",
    tone: "danger",
    icon: AlertTriangleIcon,
  },
  "expiry.soon": {
    label: "ใกล้หมดอายุ",
    tone: "warning-soft",
    icon: AlertCircleIcon,
  },
  "stock.ok": {
    label: "ปกติ",
    tone: "success-soft",
    icon: CheckCircle2Icon,
  },
  // cost and price
  "cost.missing": {
    label: "ไม่มีต้นทุน",
    tone: "warning-soft",
    icon: AlertCircleIcon,
  },
  "price.missing": {
    label: "ไม่มีราคา",
    tone: "warning-soft",
    icon: AlertCircleIcon,
  },
  "price.free": {
    label: "ไม่คิดราคา (ตัวอย่าง/โปรโมชัน)",
    tone: "info-soft",
    icon: GiftIcon,
  },
  // locations
  "location.storage": { label: "จัดเก็บ", tone: "neutral", icon: LayersIcon },
  "location.receiving": {
    label: "รับเข้า",
    tone: "info-soft",
    icon: InboxIcon,
  },
  "location.damaged": {
    label: "ชำรุด",
    tone: "danger-soft",
    icon: BanIcon,
  },
  "location.shipping": { label: "รอส่ง", tone: "charcoal", icon: SendIcon },
  // generic record state (users, customers, warehouses, products)
  active: {
    label: "ใช้งาน",
    tone: "success",
    icon: CheckCircle2Icon,
  },
  inactive: {
    label: "ปิดใช้งาน",
    tone: "neutral",
    icon: CircleOffIcon,
  },
} as const satisfies Record<string, StatusDefinition>;

export type StatusKey = keyof typeof STATUS_MAP;

export function locationKindStatus(
  kind: "storage" | "receiving" | "damaged" | "shipping",
): StatusKey {
  return `location.${kind}`;
}

// Movement quantities always show their sign, in green (in) or red (out): "+5" / "−3".
export function formatSignedQuantity(quantity: number): {
  text: string;
  className: string;
} {
  if (quantity > 0) {
    return {
      text: `+${quantity.toLocaleString("th-TH")}`,
      className: "text-success-soft-foreground",
    };
  }
  if (quantity < 0) {
    return {
      text: `−${Math.abs(quantity).toLocaleString("th-TH")}`,
      className: "text-danger-soft-foreground",
    };
  }
  return { text: "0", className: "text-muted-foreground" };
}
