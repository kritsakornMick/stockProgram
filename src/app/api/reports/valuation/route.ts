import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { bangkokDateString, parseYmd } from "@/lib/report-dates";
import { uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";

// Excel export of the stock valuation as of a day (value from the ledger).
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const asOf = url.searchParams.get("asof") ?? bangkokDateString();
  if (!parseYmd(asOf)) {
    return NextResponse.json(
      { ok: false, error: "วันที่ไม่ถูกต้อง" },
      { status: 400 },
    );
  }
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("report_stock_valuation", {
          p_customer_id: customerId || undefined,
          p_as_of: asOf,
        })
        .range(from, to),
    );
    return await sendWorkbook({
      fileName: `stock-valuation_${asOf.replaceAll("-", "")}.xlsx`,
      report: "stock_valuation",
      params: { as_of: asOf, customer_id: customerId || null },
      rows,
      workbook: {
        sheetName: "Stock valuation",
        title: "Stock Valuation · มูลค่าสต็อก",
        filterLines: [`As of ${asOf} (Asia/Bangkok)`, "Currency: THB"],
        columns: [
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
          { header: "Lot No.", thai: "เลขล็อต", value: (r) => r.lot_no },
          {
            header: "BBD",
            thai: "วันหมดอายุ",
            type: "date",
            value: (r) => r.bbd,
          },
          {
            header: "Qty in EA",
            thai: "คงเหลือ (EA)",
            type: "integer",
            value: (r) => r.qty_ea,
          },
          {
            header: "Damaged (EA)",
            thai: "ชำรุด (EA)",
            type: "integer",
            value: (r) => r.qty_damaged_ea,
          },
          {
            header: "Average cost (THB/EA)",
            thai: "ต้นทุนเฉลี่ย (บาท/EA)",
            type: "money",
            value: (r) => r.avg_unit_cost,
          },
          {
            header: "Value (THB)",
            thai: "มูลค่า (บาท)",
            type: "money",
            value: (r) => r.total_value_thb,
          },
          {
            header: "No cost",
            thai: "ไม่มีต้นทุน",
            value: (r) => (r.no_cost ? "ไม่มีต้นทุน" : ""),
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
