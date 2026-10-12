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

// Excel export of the SLA report: orders shipped and shipped on time per Bangkok day.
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
        .rpc("report_sla_daily", {
          p_from: from,
          p_to: to,
          p_customer_id: customerId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("sla", [], from, to),
      report: "sla_daily",
      params: { customer_id: customerId || null, from, to },
      rows,
      workbook: {
        sheetName: "SLA",
        title: "On-time shipping (SLA) · การส่งทันเวลา",
        filterLines: [
          `${from} - ${to}`,
          customerId ? "One customer" : "All customers",
        ],
        columns: [
          {
            header: "Shipped day",
            thai: "วันที่ส่ง",
            type: "date",
            value: (r) => r.day,
          },
          {
            header: "Shipped",
            thai: "ส่งแล้ว",
            type: "integer",
            value: (r) => r.shipped,
          },
          {
            header: "On time",
            thai: "ส่งทันเวลา",
            type: "integer",
            value: (r) => r.on_time,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
