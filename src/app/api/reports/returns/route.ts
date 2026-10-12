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

// Excel export of the returns report: returns by reason, then the total row with the return rate.
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);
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
        .rpc("report_returns", {
          p_from: from,
          p_to: to,
          p_customer_id: customerId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("returns", [], from, to),
      report: "returns",
      params: { customer_id: customerId || null, from, to },
      rows,
      workbook: {
        sheetName: "Returns",
        title: "Returns · การรับคืน",
        filterLines: [
          `${from} - ${to}`,
          customerId ? "One customer" : "All customers",
        ],
        columns: [
          {
            header: "Reason",
            thai: "เหตุผล",
            width: 28,
            value: (r) => (r.row_kind === "total" ? "TOTAL" : (r.reason ?? "")),
          },
          {
            header: "Returns",
            thai: "ครั้ง",
            type: "integer",
            value: (r) => r.returns_count,
          },
          {
            header: "Units good",
            thai: "สภาพดี (ชิ้น)",
            type: "integer",
            value: (r) => r.units_good,
          },
          {
            header: "Units damaged",
            thai: "ชำรุด (ชิ้น)",
            type: "integer",
            value: (r) => r.units_damaged,
          },
          {
            header: "Returned orders",
            thai: "ออเดอร์ที่มีรับคืน",
            type: "integer",
            value: (r) => r.returned_orders,
          },
          {
            header: "Shipped orders",
            thai: "ออเดอร์ที่ส่ง",
            type: "integer",
            value: (r) => r.shipped_orders,
          },
          {
            header: "Return rate %",
            thai: "อัตราตีกลับ %",
            value: (r) =>
              r.return_rate_pct === null ? "" : String(r.return_rate_pct),
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
