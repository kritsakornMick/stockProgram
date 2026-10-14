import { NextResponse } from "next/server";
import { z } from "zod";

import { staffShipmentColumns } from "@/features/shipments/export-columns";
import {
  SHIPMENT_REPORT_PAGE,
  loadShipmentList,
} from "@/features/shipments/queries";
import { SHIPMENT_STATUSES } from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";
import {
  authorizeExport,
  exportErrorResponse,
  ExportError,
  sendWorkbook,
} from "@/features/stock/export-service";
import { MAX_EXPORT_ROWS, exportFileName } from "@/lib/excel";
import { daysBetween } from "@/lib/report-dates";
import { uuid } from "@/lib/zod-helpers";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paramsSchema = z.object({
  from: ymd,
  to: ymd,
  customer: uuid.nullable(),
  status: z.enum(SHIPMENT_STATUSES).nullable(),
  carrier: z.string().trim().max(60).nullable(),
});

// Excel export of the shipments report: staff only, read with the caller's own client, written to
// the export audit log first (sendWorkbook). The list function pages by cursor.
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    customer: url.searchParams.get("customer") || null,
    status: url.searchParams.get("status") || null,
    carrier: url.searchParams.get("carrier") || null,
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
    const rows: ShipmentRow[] = [];
    let cursor: string | null = null;
    while (rows.length <= MAX_EXPORT_ROWS) {
      const page = await loadShipmentList(
        {
          customerId: value.customer,
          status: value.status,
          carrier: value.carrier,
          q: null,
          from: value.from,
          to: value.to,
          cursor,
        },
        SHIPMENT_REPORT_PAGE,
      );
      if (!page) throw new ExportError("อ่านข้อมูลไม่สำเร็จ กรุณาลองใหม่", 500);
      rows.push(...page.rows);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }

    return await sendWorkbook({
      fileName: exportFileName("shipments", [], value.from, value.to),
      report: "shipments",
      params: {
        from: value.from,
        to: value.to,
        customer_id: value.customer,
        status: value.status,
        carrier: value.carrier,
      },
      rows,
      workbook: {
        sheetName: "Shipments",
        title: "Shipments · รายการส่งของออก",
        filterLines: [`${value.from} - ${value.to}`],
        columns: staffShipmentColumns(),
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
