import { NextResponse } from "next/server";
import { z } from "zod";

import { portalReceivedColumns } from "@/features/portal/export-columns";
import { toReceivedRows } from "@/features/portal/queries";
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
const paramsSchema = z.object({ from: ymd, to: ymd });

// Excel export of the brand owner's own goods received. The customer comes from the session inside
// portal_client_movements; no id is accepted from the URL, and there is no money column.
export async function GET(request: Request) {
  const denied = await authorizeCustomerExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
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
    const movements = await fetchAllRows((from, to) =>
      supabase
        .rpc("portal_client_movements", { p_from: value.from, p_to: value.to })
        .range(from, to),
    );
    const rows = toReceivedRows(movements);

    return await sendWorkbook({
      fileName: exportFileName("goods-received", [], value.from, value.to),
      report: "portal_goods_received",
      params: { from: value.from, to: value.to },
      rows,
      workbook: {
        sheetName: "Goods Received",
        title: "Goods Received",
        filterLines: [
          `${formatDateCe(value.from)} - ${formatDateCe(value.to)}`,
        ],
        columns: portalReceivedColumns(),
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
