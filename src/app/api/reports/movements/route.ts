import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  sendWorkbook,
  ExportError,
} from "@/features/stock/export-service";
import {
  movementTypeSchema,
  movementsParamsSchema,
} from "@/features/stock/schemas";
import { ERROR_MESSAGES } from "@/lib/errors";
import { MAX_EXPORT_ROWS, exportFileName } from "@/lib/excel";
import { daysBetween } from "@/lib/report-dates";
import { rpc } from "@/lib/supabase/rpc";
import { createClient } from "@/lib/supabase/server";

const PAGE = 200;

type MovementApiRow = NonNullable<
  Awaited<ReturnType<typeof loadPage>>["data"]
>[number];

async function loadPage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  args: Parameters<typeof rpc<"report_movements">>[2],
) {
  return rpc(supabase, "report_movements", args);
}

// Excel export of the movements report. The report function returns at most 200 rows per call, so
// the export follows the keyset cursor until everything (up to 50,000 rows) is read.
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const types = url.searchParams.getAll("type").flatMap((value) => {
    const parsed = movementTypeSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  const parsed = movementsParamsSchema.safeParse({
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    customerId: url.searchParams.get("customer") || null,
    warehouseId: url.searchParams.get("warehouse") || null,
    actorId: url.searchParams.get("actor") || null,
    types,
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
    const rows: MovementApiRow[] = [];
    let cursor: number | null = null;
    while (rows.length <= MAX_EXPORT_ROWS) {
      const { data, error } = await loadPage(supabase, {
        p_from: value.from,
        p_to: value.to,
        p_customer_id: value.customerId,
        p_warehouse_id: value.warehouseId,
        p_types: value.types && value.types.length > 0 ? value.types : null,
        p_actor_id: value.actorId,
        p_cursor: cursor,
        p_limit: PAGE,
      });
      if (error) throw new ExportError(ERROR_MESSAGES.UNKNOWN, 500);
      const page = data ?? [];
      rows.push(...page);
      const last = page.at(-1);
      if (page.length < PAGE || !last) break;
      cursor = last.id;
    }

    return await sendWorkbook({
      fileName: exportFileName("movements", [], value.from, value.to),
      report: "stock_movements",
      params: {
        from: value.from,
        to: value.to,
        customer_id: value.customerId,
        warehouse_id: value.warehouseId,
        actor_id: value.actorId,
        types: value.types ?? [],
      },
      rows,
      workbook: {
        sheetName: "Movements",
        title: "Stock Movements · การเคลื่อนไหวสต็อก",
        filterLines: [`${value.from} - ${value.to}`],
        columns: [
          {
            header: "Time",
            thai: "เวลา",
            type: "datetime",
            value: (r) => r.created_at,
          },
          { header: "Type", thai: "ประเภท", value: (r) => r.movement_type },
          { header: "Material Code", thai: "รหัสสินค้า", value: (r) => r.sku },
          {
            header: "Material Description",
            thai: "ชื่อสินค้า",
            width: 44,
            value: (r) => r.product_name,
          },
          {
            header: "Customer",
            thai: "เจ้าของสินค้า",
            value: (r) => r.customer_code,
          },
          { header: "Warehouse", thai: "คลัง", value: (r) => r.warehouse_code },
          {
            header: "Location",
            thai: "ตำแหน่ง",
            value: (r) => r.location_code,
          },
          { header: "Lot No.", thai: "เลขล็อต", value: (r) => r.lot_no },
          {
            header: "BBD",
            thai: "วันหมดอายุ",
            type: "date",
            value: (r) => r.expiry_date,
          },
          {
            header: "Qty change (EA)",
            thai: "จำนวนเปลี่ยน (EA)",
            type: "integer",
            value: (r) => r.qty_change,
          },
          {
            header: "Balance after (EA)",
            thai: "คงเหลือ (EA)",
            type: "integer",
            value: (r) => r.balance_after,
          },
          {
            header: "Entered unit",
            thai: "หน่วยที่กรอก",
            value: (r) => r.entered_uom,
          },
          {
            header: "Entered qty",
            thai: "จำนวนที่กรอก",
            type: "integer",
            value: (r) => r.entered_qty,
          },
          {
            header: "Document No.",
            thai: "เลขที่เอกสาร",
            value: (r) => r.reference_no,
          },
          { header: "Reason", thai: "เหตุผล", value: (r) => r.reason },
          { header: "By", thai: "ผู้ทำรายการ", value: (r) => r.actor_name },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
