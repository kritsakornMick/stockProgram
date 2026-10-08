import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import {
  parseStockFilters,
  stockFilterParams,
} from "@/features/stock/stock-filters";
import { bangkokDateString } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";

// Excel export of the stock list with the same filters as the page.
export async function GET(request: Request) {
  const denied = await authorizeExport();
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const filters = parseStockFilters(
      Object.fromEntries(url.searchParams.entries()),
    );
    const supabase = await createClient();
    const rows = await fetchAllRows((from, to) => {
      let query = supabase
        .from("v_stock_on_hand")
        .select(
          "sku, product_name, unit, customer_code, warehouse_code, location_code, location_kind, lot_no, expiry_date, days_to_expiry, on_hand, unit_cost, value_thb, stock_level_id",
        )
        .order("sku", { ascending: true })
        .order("stock_level_id", { ascending: true })
        .range(from, to);
      if (filters.customerId)
        query = query.eq("customer_id", filters.customerId);
      if (filters.warehouseId)
        query = query.eq("warehouse_id", filters.warehouseId);
      if (filters.kind) query = query.eq("location_kind", filters.kind);
      if (filters.q) {
        query = query.or(
          `sku.ilike.*${filters.q}*,product_name.ilike.*${filters.q}*`,
        );
      }
      if (filters.withinDays !== null) {
        query = query.lte("days_to_expiry", filters.withinDays);
      }
      if (filters.noCost) query = query.is("unit_cost", null);
      return query;
    });

    const today = bangkokDateString();
    const params = Object.fromEntries(stockFilterParams(filters).entries());
    return await sendWorkbook({
      fileName: `stock-on-hand_${today.replaceAll("-", "")}.xlsx`,
      report: "stock_on_hand",
      params,
      rows,
      workbook: {
        sheetName: "Stock on hand",
        title: "Stock on Hand · สต็อกคงเหลือ",
        filterLines: [
          `ณ วันที่ ${today}`,
          ...Object.entries(params).map(([key, value]) => `${key}=${value}`),
        ],
        columns: [
          { header: "Material Code", thai: "รหัสสินค้า", value: (r) => r.sku },
          {
            header: "Material Description",
            thai: "ชื่อสินค้า",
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
          {
            header: "Location type",
            thai: "ชนิดตำแหน่ง",
            value: (r) => r.location_kind,
          },
          { header: "Lot No.", thai: "เลขล็อต", value: (r) => r.lot_no },
          {
            header: "BBD",
            thai: "วันหมดอายุ",
            type: "date",
            value: (r) => r.expiry_date,
          },
          {
            header: "Days to expiry",
            thai: "เหลืออีก (วัน)",
            type: "integer",
            value: (r) => r.days_to_expiry,
          },
          {
            header: "Qty in EA",
            thai: "จำนวน (EA)",
            type: "integer",
            value: (r) => r.on_hand,
          },
          {
            header: "Unit cost (THB/EA)",
            thai: "ต้นทุน/EA (บาท)",
            type: "money",
            value: (r) => r.unit_cost,
          },
          {
            header: "Value (THB)",
            thai: "มูลค่า (บาท)",
            type: "money",
            value: (r) => r.value_thb,
          },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
