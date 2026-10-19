import "server-only";

import { NextResponse } from "next/server";
import {
  authorizeCustomerExport,
  authorizeExport,
  exportErrorResponse,
  ExportError,
  sendWorkbook,
} from "@/features/stock/export-service";
import { MAX_EXPORT_ROWS, exportFileName } from "@/lib/excel";
import { shipmentLineColumns, type ShipmentReportLine } from "./line-columns";
import { loadShipmentLines, shipmentLinesFilterSchema } from "./line-queries";

export async function exportShipmentLines(request: Request, portal: boolean) {
  const denied = await (portal ? authorizeCustomerExport() : authorizeExport());
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const parsed = shipmentLinesFilterSchema.safeParse({
    from: params.get("from"),
    to: params.get("to"),
    customer: portal ? null : params.get("customer") || null,
    status: params.get("status") || null,
    q: params.get("q") ?? "",
  });
  if (!parsed.success)
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  const filters = parsed.data;
  try {
    const rows: ShipmentReportLine[] = [];
    let cursor: string | null = null;
    while (rows.length <= MAX_EXPORT_ROWS) {
      const batch = await loadShipmentLines(filters, portal, cursor);
      if (!batch)
        throw new ExportError("อ่านรายงานไม่สำเร็จ กรุณาลองใหม่", 500);
      rows.push(...batch);
      if (batch.length < 200) break;
      const next = batch.at(-1)?.sort_key;
      if (!next || next === cursor)
        throw new ExportError("อ่านหน้ารายงานถัดไปไม่สำเร็จ", 500);
      cursor = next;
    }
    return await sendWorkbook({
      fileName: exportFileName("shipment-lines", [], filters.from, filters.to),
      report: portal ? "portal_shipment_lines" : "shipment_lines",
      params: { ...filters },
      rows,
      workbook: {
        sheetName: "รับ-ส่งสินค้า",
        title: "รายงานรับ-ส่งสินค้า",
        filterLines: [`${filters.from} - ${filters.to}`],
        columns: shipmentLineColumns(portal),
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
