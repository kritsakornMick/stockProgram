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

// Excel export of the value issued per activity (the total row is the last row).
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
        .rpc("report_value_by_activity", {
          p_customer_id: customerId,
          p_from: from,
          p_to: to,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("value-by-activity", [], from, to),
      report: "value_by_activity",
      params: { customer_id: customerId, from, to },
      rows,
      workbook: {
        sheetName: "Value by activity",
        title: "Value Issued by Activity · มูลค่าเบิกออกตามกิจกรรม",
        filterLines: [`${from} - ${to}`, "Currency: THB"],
        columns: [
          {
            header: "Activity",
            thai: "กิจกรรม / แคมเปญ",
            width: 40,
            value: (r) =>
              r.row_kind === "total"
                ? "TOTAL รวม"
                : (r.activity ?? "(ไม่ระบุ)"),
          },
          {
            header: "Issued (EA)",
            thai: "เบิกออก (EA)",
            type: "integer",
            value: (r) => r.issued_ea,
          },
          {
            header: "Value (THB)",
            thai: "มูลค่า (บาท)",
            type: "money",
            value: (r) => r.value_thb,
          },
          {
            header: "Documents",
            thai: "จำนวนเอกสาร",
            type: "integer",
            value: (r) => r.documents,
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
