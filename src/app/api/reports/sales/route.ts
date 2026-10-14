import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { exportFileName } from "@/lib/excel";
import { daysBetween, parseYmd } from "@/lib/report-dates";
import { textParam, uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";
import { featureOffResponse } from "@/lib/feature-gate";

// Excel export of the sales report by product (the total row is the last row).
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);
  const activity = textParam(
    url.searchParams.get("activity") ?? undefined,
    200,
  );
  const range = parseYmd(from) && parseYmd(to) ? daysBetween(from, to) : null;
  if (!customerId || range === null || range < 0 || range > 365) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((start, end) =>
      supabase
        .rpc("report_sales_by_product", {
          p_customer_id: customerId,
          p_from: from,
          p_to: to,
          p_activity_ref: activity || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("sales-by-product", [], from, to),
      report: "sales_by_product",
      params: { customer_id: customerId, from, to, activity: activity || null },
      rows,
      workbook: {
        sheetName: "Sales by product",
        title: "Sales by Product · ยอดขายตามสินค้า",
        filterLines: [
          `${from} - ${to}`,
          activity ? `Activity: ${activity}` : "Activity: all",
          "Currency: THB",
        ],
        columns: [
          {
            header: "Material Code",
            thai: "รหัสสินค้า",
            value: (r) => (r.row_kind === "total" ? "TOTAL" : r.sku),
          },
          {
            header: "Material Description",
            thai: "ชื่อสินค้า",
            width: 44,
            value: (r) => r.product_name,
          },
          {
            header: "Sold (EA)",
            thai: "ขาย (EA)",
            type: "integer",
            value: (r) => r.qty_ea,
          },
          {
            header: "Revenue (THB)",
            thai: "รายได้ (บาท)",
            type: "money",
            value: (r) => r.revenue_thb,
          },
          {
            header: "Cost (THB)",
            thai: "ต้นทุน (บาท)",
            type: "money",
            value: (r) => r.cost_thb,
          },
          {
            header: "Gross profit (THB)",
            thai: "กำไรขั้นต้น (บาท)",
            type: "money",
            value: (r) => r.gross_profit_thb,
          },
          {
            header: "Margin %",
            thai: "กำไร %",
            value: (r) => (r.margin_pct === null ? "" : String(r.margin_pct)),
          },
          {
            header: "Rows without price",
            thai: "รายการที่ไม่มีราคา",
            type: "integer",
            value: (r) => r.rows_without_price,
          },
          {
            header: "Rows without cost",
            thai: "รายการที่ไม่มีต้นทุน",
            type: "integer",
            value: (r) => r.rows_without_cost,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
