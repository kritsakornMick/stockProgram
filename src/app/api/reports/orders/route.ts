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

// Excel export of the orders report: orders per Bangkok day of creation and status, with units.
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
        .rpc("report_orders_summary", {
          p_from: from,
          p_to: to,
          p_customer_id: customerId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: exportFileName("orders", [], from, to),
      report: "orders_summary",
      params: { customer_id: customerId || null, from, to },
      rows,
      workbook: {
        sheetName: "Orders",
        title: "Orders by day and status · ออเดอร์ตามวันและสถานะ",
        filterLines: [
          `${from} - ${to}`,
          customerId ? "One customer" : "All customers",
        ],
        columns: [
          {
            header: "Created day",
            thai: "วันที่สร้าง",
            type: "date",
            value: (r) => r.day,
          },
          { header: "Status", thai: "สถานะ", value: (r) => r.status },
          {
            header: "Orders",
            thai: "ออเดอร์",
            type: "integer",
            value: (r) => r.orders,
          },
          {
            header: "Units ordered",
            thai: "สั่ง (ชิ้น)",
            type: "integer",
            value: (r) => r.units_ordered,
          },
          {
            header: "Units shipped",
            thai: "ส่งแล้ว (ชิ้น)",
            type: "integer",
            value: (r) => r.units_shipped,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
