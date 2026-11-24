import type { Database } from "@/types/database";
import type { ExcelColumn } from "@/lib/excel";
import { bangkokDay } from "@/lib/dates";
import { statusText } from "./export-columns";

export type ShipmentReportLine =
  Database["public"]["Functions"]["portal_shipment_lines"]["Returns"][number] & {
    customer_code?: string;
  };

// The API contract's column order, including the stable allocation key. No monetary fields.
// Business dates use the same Christian-era dd/mm/yyyy cells as the existing client reports.
export function shipmentLineColumns(
  portal = false,
): ExcelColumn<ShipmentReportLine>[] {
  const columns: ExcelColumn<ShipmentReportLine>[] = [
    {
      header: "Allocation key",
      thai: "ลำดับอ้างอิง",
      value: (r) => r.sort_key,
    },
    {
      header: "Shipment No.",
      thai: "เลขที่รายการส่ง",
      value: (r) => r.issue_no,
    },
    {
      header: "Shipment date",
      thai: "วันที่ส่ง",
      type: "date",
      value: (r) => r.shipped_date,
    },
    {
      header: "Status",
      thai: "สถานะ",
      value: (r) => statusText(r.delivery_status),
    },
    {
      header: "Delivered",
      thai: "วันที่ถึงผู้รับ",
      type: "date",
      value: (r) => bangkokDay(r.delivered_at),
    },
    { header: "Carrier", thai: "ขนส่ง", value: (r) => r.carrier },
    {
      header: "Tracking No.",
      thai: "เลขพัสดุ",
      value: (r) => r.carrier_tracking_no,
    },
    {
      header: "Delivery document",
      thai: "เลขที่เอกสารการส่ง",
      value: (r) => r.delivery_doc_no,
    },
    { header: "Recipient", thai: "ชื่อผู้รับ", value: (r) => r.recipient_name },
    { header: "Phone", thai: "เบอร์โทร", value: (r) => r.recipient_phone },
    {
      header: "Address",
      thai: "ที่อยู่",
      width: 50,
      value: (r) => r.recipient_address,
    },
    {
      header: "Postcode",
      thai: "รหัสไปรษณีย์",
      value: (r) => r.recipient_postcode,
    },
    { header: "Activity", thai: "กิจกรรม", value: (r) => r.activity_ref },
    ...(!portal
      ? [
          {
            header: "Customer",
            thai: "รหัสเจ้าของสินค้า",
            value: (r: ShipmentReportLine) => r.customer_code,
          },
        ]
      : []),
    { header: "SKU", thai: "รหัสสินค้า", value: (r) => r.sku },
    { header: "Product", thai: "ชื่อสินค้า", value: (r) => r.product_name },
    {
      header: "Description",
      thai: "รายละเอียดสินค้า",
      width: 40,
      value: (r) => r.product_description,
    },
    { header: "Lot", thai: "ล็อต", value: (r) => r.lot_no },
    {
      header: "BBD",
      thai: "วันหมดอายุ",
      type: "date",
      value: (r) => r.expiry_date,
    },
    {
      header: "Received",
      thai: "วันที่รับเข้า",
      type: "date",
      value: (r) => r.received_date,
    },
    {
      header: "Quantity",
      thai: "จำนวน",
      type: "integer",
      value: (r) => r.qty_ea,
    },
    {
      header: "Proofs",
      thai: "จำนวนหลักฐาน",
      type: "integer",
      value: (r) => r.proof_count,
    },
    { header: "Note", thai: "หมายเหตุ", value: (r) => r.note },
  ];
  return columns;
}
