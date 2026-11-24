import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { exportFileName } from "@/lib/excel";
import { daysBetween, parseYmd } from "@/lib/report-dates";
import { uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";
import { featureOffResponse } from "@/lib/feature-gate";

const REASONS: Record<string, string> = {
  damaged: "Damaged ชำรุด",
  lost: "Lost สูญหาย",
  count_mismatch: "Count mismatch นับไม่ตรง",
};

// Excel export of the value of damaged, lost and miscounted stock.
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);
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
        .rpc("report_loss_value", {
          p_customer_id: customerId,
          p_from: from,
          p_to: to,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("loss-value", [], from, to),
      report: "loss_value",
      params: { customer_id: customerId, from, to },
      rows,
      workbook: {
        sheetName: "Loss value",
        title: "Damaged / Lost Value · มูลค่าเสียหาย/สูญหาย",
        filterLines: [`${from} - ${to}`, "Currency: THB · positive = loss"],
        columns: [
          {
            header: "Row",
            thai: "ชนิดแถว",
            value: (r) =>
              r.row_kind === "total"
                ? "TOTAL"
                : r.row_kind === "subtotal"
                  ? "Subtotal"
                  : "",
          },
          {
            header: "Reason",
            thai: "เหตุผล",
            width: 28,
            value: (r) => (r.reason ? (REASONS[r.reason] ?? r.reason) : ""),
          },
          { header: "Material Code", thai: "รหัสสินค้า", value: (r) => r.sku },
          {
            header: "Material Description",
            thai: "ชื่อสินค้า",
            width: 40,
            value: (r) => r.product_name,
          },
          {
            header: "Qty in EA",
            thai: "จำนวน (EA)",
            type: "integer",
            value: (r) => r.qty_ea,
          },
          {
            header: "Value (THB)",
            thai: "มูลค่า (บาท)",
            type: "money",
            value: (r) => r.value_thb,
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
