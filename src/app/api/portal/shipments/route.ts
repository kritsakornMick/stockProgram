import { NextResponse } from "next/server";
import { z } from "zod";

import { portalShipmentColumns } from "@/features/shipments/export-columns";
import type { PortalShipmentRow } from "@/features/shipments/export-columns";
import { toPortalShipment } from "@/features/portal/queries";
import {
  authorizeCustomerExport,
  exportErrorResponse,
  ExportError,
  sendWorkbook,
} from "@/features/stock/export-service";
import { formatDateCe } from "@/lib/dates";
import { MAX_EXPORT_ROWS, exportFileName } from "@/lib/excel";
import { logger } from "@/lib/logger";
import { daysBetween } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paramsSchema = z.object({
  from: ymd,
  to: ymd,
  q: z.string().trim().max(100).optional(),
});
const PAGE = 200;

// Excel export of the brand owner's own shipments (portal_shipments takes the customer from the
// session). The phone number of the recipient is in the file; there is no money.
export async function GET(request: Request) {
  const denied = await authorizeCustomerExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    q: url.searchParams.get("q") ?? undefined,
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
    const rows: PortalShipmentRow[] = [];
    let cursor: string | undefined;
    while (rows.length <= MAX_EXPORT_ROWS) {
      const { data, error } = await supabase.rpc("portal_shipments", {
        p_from: value.from,
        p_to: value.to,
        p_search: value.q || undefined,
        p_cursor: cursor,
        p_limit: PAGE,
      });
      if (error) {
        logger.error("portal.shipments_export_failed", error);
        throw new ExportError("อ่านข้อมูลไม่สำเร็จ กรุณาลองใหม่", 500);
      }
      rows.push(...data.map(toPortalShipment));
      if (data.length < PAGE) break;
      cursor = data[data.length - 1]?.sort_key;
    }

    return await sendWorkbook({
      fileName: exportFileName("shipments", [], value.from, value.to),
      report: "portal_shipments",
      params: { from: value.from, to: value.to, search: value.q ?? null },
      rows,
      workbook: {
        sheetName: "Shipments",
        title: "Shipments",
        filterLines: [
          `${formatDateCe(value.from)} - ${formatDateCe(value.to)}`,
        ],
        columns: portalShipmentColumns(),
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
