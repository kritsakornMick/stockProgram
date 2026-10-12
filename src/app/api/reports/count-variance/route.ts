import { NextResponse } from "next/server";

import {
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { authorizeAction } from "@/lib/auth";
import { uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";

// Excel export of the variance report of one stock count (admin with a verified second step).
// The lines first, then the summary row. The export is written to the audit log by sendWorkbook.
export async function GET(request: Request) {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error.message },
      { status: 403 },
    );
  }
  const url = new URL(request.url);
  const countId = uuidParam(url.searchParams.get("count") ?? undefined);
  if (!countId) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((start, end) =>
      supabase
        .rpc("report_count_variance", { p_count_id: countId })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: `count-variance_${countId.slice(0, 8)}.xlsx`,
      report: "count-variance",
      params: { count_id: countId },
      rows,
      workbook: {
        sheetName: "Count variance",
        title: "Count variance · ผลต่างการนับสต็อก",
        filterLines: [`count ${countId}`],
        columns: [
          {
            header: "Kind",
            thai: "ประเภท",
            width: 10,
            value: (r) => r.row_kind,
          },
          { header: "SKU", thai: "รหัสสินค้า", value: (r) => r.sku },
          {
            header: "Product",
            thai: "ชื่อสินค้า",
            value: (r) => r.product_name,
          },
          {
            header: "Location",
            thai: "ตำแหน่ง",
            value: (r) => r.location_code,
          },
          { header: "Lot", thai: "ล็อต", value: (r) => r.lot_no },
          {
            header: "System qty at count",
            thai: "ในระบบตอนนับ",
            type: "integer",
            value: (r) => r.system_qty_at_count,
          },
          {
            header: "Counted",
            thai: "นับได้",
            type: "integer",
            value: (r) => r.counted_qty,
          },
          {
            header: "Difference",
            thai: "ผลต่าง",
            type: "integer",
            value: (r) => r.delta,
          },
          {
            header: "Applied",
            thai: "ปรับสต็อกแล้ว",
            type: "integer",
            value: (r) => r.applied_delta,
          },
          {
            header: "Lines",
            thai: "รายการทั้งหมด",
            type: "integer",
            value: (r) => r.lines,
          },
          {
            header: "Lines without difference",
            thai: "รายการที่ตรงกัน",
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
