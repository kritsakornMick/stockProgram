import { NextResponse } from "next/server";
import { z } from "zod";

import { portalMovementColumns } from "@/features/portal/export-columns";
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
const paramsSchema = z.object({
  from: ymd,
  to: ymd,
  activity: z.string().trim().max(200).optional(),
});

// Excel export of the brand owner's own Stock Movement Report: the same rows and field names as
// the staff export of the first client's report, without locations and staff names. The customer
// comes from the session inside portal_client_movements.
export async function GET(request: Request) {
  const denied = await authorizeCustomerExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    activity: url.searchParams.get("activity") ?? undefined,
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
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("portal_client_movements", {
          p_from: value.from,
          p_to: value.to,
          p_activity_ref: value.activity || undefined,
        })
        .range(from, to),
    );

    return await sendWorkbook({
      fileName: exportFileName("stock-movement", [], value.from, value.to),
      report: "portal_stock_movement",
      params: {
        from: value.from,
        to: value.to,
        activity: value.activity ?? null,
      },
      rows,
      workbook: {
        sheetName: "Stock Movement",
        title: "Stock Movement Report",
        filterLines: [
          `${formatDateCe(value.from)} - ${formatDateCe(value.to)}`,
          value.activity ? `Activity: ${value.activity}` : "Activity: all",
        ],
        columns: portalMovementColumns(),
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
