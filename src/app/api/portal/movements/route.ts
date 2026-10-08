import { NextResponse } from "next/server";
import { z } from "zod";

import {
  authorizeCustomerExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { formatDateCe } from "@/lib/dates";
import { exportFileName } from "@/lib/excel";
import { daysBetween } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paramsSchema = z.object({
  from: ymd,
  to: ymd,
  activity: z.string().trim().max(200).optional(),
});

const TYPE_LABELS: Record<string, string> = {
  receive: "Receive",
  issue: "Issue",
  adjust: "Adjust",
  import: "Import",
};

// Excel export of the brand owner's own Stock Movement Report: the same rows and field names as
// the staff export of the first client's report, without locations and staff names. The customer
// comes from the session inside portal_client_movements.
export async function GET(request: Request) {
  const denied = await authorizeCustomerExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    activity: url.searchParams.get("activity") ?? undefined,
  });
  const range = parsed.success
    ? daysBetween(parsed.data.from, parsed.data.to)
    : null;
  if (!parsed.success || range === null || range < 0 || range > 365) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }
  const value = parsed.data;

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("portal_client_movements", {
          p_from: value.from,
          p_to: value.to,
          p_activity_ref: value.activity || undefined,
        })
        .range(from, to),
    );

    return await sendWorkbook({
      fileName: exportFileName("stock-movement", [], value.from, value.to),
      report: "portal_stock_movement",
      params: {
        from: value.from,
        to: value.to,
        activity: value.activity ?? null,
      },
      rows,
      workbook: {
        sheetName: "Stock Movement",
        title: "Stock Movement Report",
        filterLines: [
          `${formatDateCe(value.from)} - ${formatDateCe(value.to)}`,
          value.activity ? `Activity: ${value.activity}` : "Activity: all",
        ],
        columns: [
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
          {
            header: "BBD",
            thai: "วันหมดอายุ",
            type: "date",
            value: (r) => r.bbd,
          },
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
          {
            header: "Unit cost (THB/EA)",
            thai: "ต้นทุน/EA (บาท)",
            type: "money",
            value: (r) => r.unit_cost,
          },
          {
            header: "Value (THB)",
            thai: "มูลค่า (บาท)",
            type: "money",
            value: (r) => r.value_thb,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
