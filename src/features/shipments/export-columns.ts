import {
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
} from "@/features/shipments/status";
import type { ShipmentItem, ShipmentRow } from "@/features/shipments/types";
import { carrierLabel } from "@/lib/carriers";
import type { ExcelColumn } from "@/lib/excel";

// The columns of the shipments Excel exports (staff report and customer portal). No money: a
// shipment is goods, a recipient and a carrier. The customer export has the phone number of its own recipients.

// "SKU-1 x 5; SKU-2 x 2": what left in one shipment, as one cell.
export function itemsText(items: readonly ShipmentItem[]): string {
  return items.map((item) => `${item.sku} x ${item.qtyEa}`).join("; ");
}

export function itemsTotal(items: readonly ShipmentItem[]): number {
  return items.reduce((sum, item) => sum + item.qtyEa, 0);
}

export function statusText(status: string): string {
  return isShipmentStatus(status) ? SHIPMENT_STATUS_LABELS[status] : status;
}

export function staffShipmentColumns(): ExcelColumn<ShipmentRow>[] {
  return [
    { header: "Shipment No.", thai: "เลขที่", value: (r) => r.issueNo },
    {
      header: "Created",
      thai: "วันที่สร้าง",
      type: "datetime",
      value: (r) => r.createdAt,
    },
    { header: "Customer", thai: "เจ้าของสินค้า", value: (r) => r.customerCode },
    {
      header: "Recipient",
      thai: "ผู้รับ",
      width: 28,
      value: (r) => r.recipientName,
    },
    { header: "Phone", thai: "เบอร์โทร", value: (r) => r.recipientPhone },
    {
      header: "Address",
      thai: "ที่อยู่",
      width: 50,
      value: (r) => r.recipientAddress,
    },
    {
      header: "Postcode",
      thai: "รหัสไปรษณีย์",
      value: (r) => r.recipientPostcode,
    },
    {
      header: "Carrier",
      thai: "ขนส่ง",
      value: (r) => (r.carrier ? carrierLabel(r.carrier) : ""),
    },
    {
      header: "Tracking No.",
      thai: "เลขพัสดุ",
      value: (r) => r.carrierTrackingNo,
    },
    { header: "Activity", thai: "กิจกรรม", value: (r) => r.activityRef },
    { header: "Status", thai: "สถานะ", value: (r) => statusText(r.status) },
    {
      header: "Delivered",
      thai: "ถึงผู้รับเมื่อ",
      type: "datetime",
      value: (r) => r.deliveredAt,
    },
    {
      header: "Items",
      thai: "สินค้า",
      width: 44,
      value: (r) => itemsText(r.items),
    },
    {
      header: "Total qty",
      thai: "จำนวนรวม",
      type: "integer",
      value: (r) => itemsTotal(r.items),
    },
    {
      header: "Status note",
      thai: "หมายเหตุสถานะ",
      value: (r) => r.statusNote,
    },
  ];
}

// The row the customer portal reads (portal_shipments), already turned into the app shape.
export type PortalShipmentRow = Omit<
  ShipmentRow,
  | "issueId"
  | "customerId"
  | "customerCode"
  | "customerName"
  | "statusNote"
  | "statusChangedAt"
>;

export function portalShipmentColumns(): ExcelColumn<PortalShipmentRow>[] {
  return [
    { header: "Shipment No.", thai: "เลขที่", value: (r) => r.issueNo },
    {
      header: "Created",
      thai: "วันที่สร้าง",
      type: "datetime",
      value: (r) => r.createdAt,
    },
    {
      header: "Recipient",
      thai: "ผู้รับ",
      width: 28,
      value: (r) => r.recipientName,
    },
    { header: "Phone", thai: "เบอร์โทร", value: (r) => r.recipientPhone },
    {
      header: "Address",
      thai: "ที่อยู่",
      width: 50,
      value: (r) => r.recipientAddress,
    },
    {
      header: "Postcode",
      thai: "รหัสไปรษณีย์",
      value: (r) => r.recipientPostcode,
    },
    {
      header: "Carrier",
      thai: "ขนส่ง",
      value: (r) => (r.carrier ? carrierLabel(r.carrier) : ""),
    },
    {
      header: "Tracking No.",
      thai: "เลขพัสดุ",
      value: (r) => r.carrierTrackingNo,
    },
    { header: "Activity", thai: "กิจกรรม", value: (r) => r.activityRef },
    { header: "Status", thai: "สถานะ", value: (r) => statusText(r.status) },
    {
      header: "Delivered",
      thai: "ถึงผู้รับเมื่อ",
      type: "datetime",
      value: (r) => r.deliveredAt,
    },
    {
      header: "Items",
      thai: "สินค้า",
      width: 44,
      value: (r) => itemsText(r.items),
    },
    {
      header: "Total qty",
      thai: "จำนวนรวม",
      type: "integer",
      value: (r) => itemsTotal(r.items),
    },
  ];
}
