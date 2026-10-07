import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { stockCardParamsSchema } from "@/features/stock/schemas";
import { exportFileName } from "@/lib/excel";
import { daysBetween } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";

const ROW_LABELS = {
  opening: "Opening balance",
  closing: "Closing balance",
  movement: "",
} as const;

// Excel export of a product's stock card: opening row, movements with a running balance, closing row.
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = stockCardParamsSchema.safeParse({
    productId: url.searchParams.get("product"),
    from: url.searchParams.get("from"),
    to: url.searchParams.get("to"),
    warehouseId: url.searchParams.get("warehouse") || null,
    lotId: url.searchParams.get("lot") || null,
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
    const product = await supabase
      .from("products")
      .select("sku, name")
      .eq("id", value.productId)
      .maybeSingle();
    if (!product.data) {
      return NextResponse.json(
        { ok: false, error: "ไม่พบสินค้า" },
        { status: 404 },
      );
    }
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("report_stock_card", {
          p_product_id: value.productId,
          p_from: value.from,
          p_to: value.to,
          p_warehouse_id: value.warehouseId ?? undefined,
          p_lot_id: value.lotId ?? undefined,
        })
        .range(from, to),
    );

    const sku = product.data.sku;
    return await sendWorkbook({
      fileName: exportFileName("stock-card", [sku], value.from, value.to),
      report: "stock_card",
      params: {
        product_id: value.productId,
        from: value.from,
        to: value.to,
        warehouse_id: value.warehouseId,
        lot_id: value.lotId,
      },
      rows,
      workbook: {
        sheetName: "Stock Card",
        title: `Stock Card · ${sku} ${product.data.name}`,
        filterLines: [`${value.from} - ${value.to}`],
        columns: [
          {
            header: "Time",
            thai: "เวลา",
            type: "datetime",
            value: (r) => r.created_at,
          },
          {
            header: "Entry",
            thai: "รายการ",
            value: (r) =>
              ROW_LABELS[r.row_type as keyof typeof ROW_LABELS] ||
              r.movement_type,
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
            header: "In / Out (EA)",
            thai: "รับ / จ่าย",
            type: "integer",
            value: (r) => r.qty_change,
          },
          {
            header: "Balance (EA)",
            thai: "คงเหลือ",
            type: "integer",
            value: (r) => r.balance,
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
