import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { intParam, uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";
import { featureOffResponse } from "@/lib/feature-gate";

// Excel export of the expiring-lots report (lots already expired included, flagged). Staff only.
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);
  const warehouseId = uuidParam(url.searchParams.get("warehouse") ?? undefined);
  const days = intParam(url.searchParams.get("days") ?? undefined, 0, 3650);
  if (days === null) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((start, end) =>
      supabase
        .rpc("report_expiring", {
          p_days: days,
          p_warehouse_id: warehouseId || undefined,
          p_customer_id: customerId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: `expiring_${days}d_${new Date().toISOString().slice(0, 10).replaceAll("-", "")}.xlsx`,
      report: "expiring",
      params: {
        days,
        customer_id: customerId || null,
        warehouse_id: warehouseId || null,
      },
      rows,
      workbook: {
        sheetName: "Expiring",
        title: "Expiring lots · สินค้าใกล้หมดอายุ",
        filterLines: [
          `within ${days} days`,
          customerId ? "One customer" : "All customers",
          warehouseId ? "One warehouse" : "All warehouses",
        ],
        columns: [
          { header: "SKU", thai: "รหัสสินค้า", value: (r) => r.sku },
          {
            header: "Product",
            thai: "ชื่อสินค้า",
            value: (r) => r.product_name,
          },
          { header: "Owner", thai: "เจ้าของ", value: (r) => r.customer_code },
          { header: "Lot", thai: "ล็อต", value: (r) => r.lot_no },
          {
            header: "BBD",
            thai: "วันหมดอายุ",
            type: "date",
            value: (r) => r.expiry_date,
          },
          {
            header: "Days left",
            thai: "เหลืออีก (วัน)",
            type: "integer",
            value: (r) => r.days_left,
          },
          {
            header: "Expired",
            thai: "หมดอายุแล้ว",
            value: (r) => (r.expired ? "YES" : "NO"),
          },
          {
            header: "On hand",
            thai: "คงเหลือ (ชิ้น)",
            type: "integer",
            value: (r) => r.on_hand,
          },
          {
            header: "Locations",
            thai: "จำนวนตำแหน่ง",
            type: "integer",
            value: (r) => r.location_count,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
