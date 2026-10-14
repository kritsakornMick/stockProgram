import type { PortalReceivedRow } from "@/features/portal/types";
import type { ExcelColumn } from "@/lib/excel";
import type { Database } from "@/types/database";

// The columns of the Excel exports a brand owner can trigger from the portal. Owner decision
// 2026-10-14: a customer never gets money, so there is no cost, value, price or "money" column in
// either export. The staff exports keep their value columns (src/app/api/reports/client/*).

export type PortalStockExportRow =
  Database["public"]["Functions"]["portal_stock"]["Returns"][number];
export type PortalMovementExportRow =
  Database["public"]["Functions"]["portal_client_movements"]["Returns"][number];

const TYPE_LABELS: Record<string, string> = {
  receive: "Receive",
  issue: "Issue",
  adjust: "Adjust",
  import: "Import",
};

// Stock Amount Report: current stock per material code and lot.
export function portalStockColumns(): ExcelColumn<PortalStockExportRow>[] {
  return [
    {
      header: "Material Code",
      thai: "รหัสสินค้า",
      value: (r) => r.material_code,
    },
    {
      header: "Material Description",
      thai: "ชื่อสินค้า",
      width: 44,
      value: (r) => r.material_description,
    },
    { header: "Lot No.", thai: "เลขล็อต", value: (r) => r.lot_no },
    { header: "BBD", thai: "วันหมดอายุ", type: "date", value: (r) => r.bbd },
    {
      header: "Qty in EA",
      thai: "จำนวน (EA)",
      type: "integer",
      value: (r) => r.qty_ea,
    },
    {
      header: "Qty in packs",
      thai: "จำนวนเป็นลัง",
      value: (r) => r.pack_display,
    },
    {
      header: "Damaged (EA)",
      thai: "ชำรุด (EA)",
      type: "integer",
      value: (r) => r.qty_damaged_ea,
    },
  ];
}

// Stock Movement Report: the same fields as the staff report of the first client, without
// locations, staff names and money.
export function portalMovementColumns(): ExcelColumn<PortalMovementExportRow>[] {
  return [
    {
      header: "Material Code",
      thai: "รหัสสินค้า",
      value: (r) => r.material_code,
    },
    {
      header: "Material Description",
      thai: "ชื่อสินค้า",
      width: 44,
      value: (r) => r.material_description,
    },
    { header: "BBD", thai: "วันหมดอายุ", type: "date", value: (r) => r.bbd },
    {
      header: "Qty in EA",
      thai: "จำนวน (EA)",
      type: "integer",
      value: (r) => r.qty_ea,
    },
    { header: "Activity", thai: "กิจกรรม", value: (r) => r.activity },
    {
      header: "Date of receive",
      thai: "วันที่รับ",
      type: "date",
      value: (r) => r.received_date,
    },
    {
      header: "Invoice number from the brand owner",
      thai: "เลขที่ Invoice เจ้าของสินค้า",
      value: (r) => r.invoice_no,
    },
    {
      header: "Date of delivery",
      thai: "วันที่ส่ง",
      type: "date",
      value: (r) => r.delivered_date,
    },
    {
      header: "Delivery document",
      thai: "เอกสารการส่ง",
      value: (r) => r.delivery_doc_no,
    },
    {
      header: "Document No.",
      thai: "เลขที่เอกสาร",
      value: (r) => r.doc_no,
    },
    {
      header: "Type",
      thai: "ประเภท",
      value: (r) => TYPE_LABELS[r.doc_type] ?? r.doc_type,
    },
  ];
}

// Goods received: the receipt lines of the movement function, without locations, staff names and
// money. The brand owner's invoice number is a document number, not an amount.
export function portalReceivedColumns(): ExcelColumn<PortalReceivedRow>[] {
  return [
    {
      header: "Date of receive",
      thai: "วันที่รับ",
      type: "date",
      value: (r) => r.receivedDate,
    },
    {
      header: "Material Code",
      thai: "รหัสสินค้า",
      value: (r) => r.materialCode,
    },
    {
      header: "Material Description",
      thai: "ชื่อสินค้า",
      width: 44,
      value: (r) => r.description,
    },
    { header: "BBD", thai: "วันหมดอายุ", type: "date", value: (r) => r.bbd },
    {
      header: "Qty in EA",
      thai: "จำนวน (EA)",
      type: "integer",
      value: (r) => r.qtyEa,
    },
    {
      header: "Invoice number from the brand owner",
      thai: "เลขที่ Invoice เจ้าของสินค้า",
      value: (r) => r.invoiceNo,
    },
    {
      header: "Document No.",
      thai: "เลขที่เอกสาร",
      value: (r) => r.docNo,
    },
  ];
}
