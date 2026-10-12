import { NextResponse } from "next/server";

import {
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { authorizeAction } from "@/lib/auth";
import { exportFileName } from "@/lib/excel";
import { daysBetween, parseYmd } from "@/lib/report-dates";
import { uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";

// Excel export of the count accuracy report (admin with a verified second step).
export async function GET(request: Request) {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error.message },
      { status: 403 },
    );
  }
  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const warehouseId = uuidParam(url.searchParams.get("warehouse") ?? undefined);
  const range = parseYmd(from) && parseYmd(to) ? daysBetween(from, to) : null;
  if (range === null || range < 0 || range > 365) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((start, end) =>
      supabase
        .rpc("report_count_accuracy", {
          p_from: from,
          p_to: to,
          p_warehouse_id: warehouseId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("count-accuracy", [], from, to),
      report: "count-accuracy",
      params: { from, to, warehouse_id: warehouseId || null },
      rows,
      workbook: {
        sheetName: "Count accuracy",
        title: "Count accuracy · ความแม่นยำของสต็อกจากการนับ",
        filterLines: [
          `${from} - ${to}`,
          warehouseId ? "One warehouse" : "All warehouses",
        ],
        columns: [
          {
            header: "Count no",
            thai: "เลขที่ใบนับ",
            value: (r) => (r.row_kind === "total" ? "TOTAL" : r.count_no),
          },
          { header: "Warehouse", thai: "คลัง", value: (r) => r.warehouse_code },
          {
            header: "Approved",
            thai: "อนุมัติเมื่อ",
            type: "datetime",
            value: (r) => r.approved_at,
          },
          {
            header: "Lines",
            thai: "รายการที่นับ",
            type: "integer",
            value: (r) => r.lines,
          },
          {
            header: "Lines without difference",
            thai: "ตรงกับระบบ",
            type: "integer",
            value: (r) => r.zero_variance_lines,
          },
          {
            header: "Accuracy %",
            thai: "ความแม่นยำ %",
            value: (r) =>
              r.accuracy_pct === null ? "" : String(r.accuracy_pct),
          },
          {
            header: "Units over",
            thai: "นับได้เกิน (ชิ้น)",
            type: "integer",
            value: (r) => r.units_over,
          },
          {
            header: "Units short",
            thai: "นับได้ขาด (ชิ้น)",
            type: "integer",
            value: (r) => r.units_short,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
