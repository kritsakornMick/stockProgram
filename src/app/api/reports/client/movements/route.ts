import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { clientReportParamsSchema } from "@/features/stock/schemas";
import { formatDateCe } from "@/lib/dates";
import { exportFileName } from "@/lib/excel";
import { daysBetween } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";
import { featureOffResponse } from "@/lib/feature-gate";

const TYPE_LABELS: Record<string, string> = {
  receive: "Receive",
  issue: "Issue",
  adjust: "Adjust",
  import: "Import",
};

// Excel export of the first client's Stock Movement Report: the same rows as the screen, with the
// client's field names (Material Code, BBD, Qty in EA, Activity, Date of receive, Invoice number
// from the brand owner, Date of delivery, Delivery document).
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = clientReportParamsSchema.safeParse({
    customerId: url.searchParams.get("customer"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    activity: url.searchParams.get("activity") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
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
    const customer = await supabase
      .from("customers")
      .select("code")
      .eq("id", value.customerId)
      .maybeSingle();
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("report_client_movements", {
          p_customer_id: value.customerId,
          p_from: value.from,
          p_to: value.to,
          p_activity_ref: value.activity ?? undefined,
          p_kind: value.kind,
        })
        .range(from, to),
    );

    const code = customer.data?.code ?? "CUSTOMER";
    return await sendWorkbook({
      fileName: exportFileName("stock-movement", [code], value.from, value.to),
      report: "client_stock_movement",
      params: {
        customer: code,
        from: value.from,
        to: value.to,
        activity: value.activity,
        kind: value.kind,
      },
      rows,
      workbook: {
        sheetName: "Stock Movement",
        title: `Stock Movement Report · ${code}`,
        filterLines: [
          `${formatDateCe(value.from)} - ${formatDateCe(value.to)}`,
          value.activity ? `Activity: ${value.activity}` : "Activity: all",
          `Type: ${value.kind}`,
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
            header: "Movement date",
            thai: "วันที่เคลื่อนไหว",
            type: "date",
            value: (r) => r.movement_date,
          },
          {
            header: "Location",
            thai: "ตำแหน่ง",
            value: (r) => r.location_code,
          },
          { header: "By", thai: "ผู้ทำรายการ", value: (r) => r.actor_name },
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
