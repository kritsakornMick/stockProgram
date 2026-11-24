import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { uuidParam } from "@/lib/search-params";
import { createClient } from "@/lib/supabase/server";
import { featureOffResponse } from "@/lib/feature-gate";

// Excel export of the aging report: every product x location with stock and how long it has not
// moved. Staff only; the export is written to the audit log first (sendWorkbook).
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const customerId = uuidParam(url.searchParams.get("customer") ?? undefined);
  const warehouseId = uuidParam(url.searchParams.get("warehouse") ?? undefined);

  try {
    const supabase = await createClient();
    const rows = await fetchAllRows((start, end) =>
      supabase
        .rpc("report_aging", {
          p_warehouse_id: warehouseId || undefined,
          p_customer_id: customerId || undefined,
        })
        .range(start, end),
    );
    return await sendWorkbook({
      fileName: `aging_${new Date().toISOString().slice(0, 10).replaceAll("-", "")}.xlsx`,
      report: "aging",
      params: {
        customer_id: customerId || null,
        warehouse_id: warehouseId || null,
      },
      rows,
      workbook: {
        sheetName: "Aging",
        title: "Aging · สินค้าค้างสต็อก",
        filterLines: [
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
          { header: "Warehouse", thai: "คลัง", value: (r) => r.warehouse_code },
          {
            header: "Location",
            thai: "ตำแหน่ง",
            value: (r) => r.location_code,
          },
          {
            header: "On hand",
            thai: "คงเหลือ (ชิ้น)",
            type: "integer",
            value: (r) => r.on_hand,
          },
          {
            header: "Last inbound",
            thai: "รับเข้าล่าสุด",
            type: "date",
            value: (r) => r.last_inbound_date,
          },
          {
            header: "Last outbound",
            thai: "ส่งออกล่าสุด",
            type: "date",
            value: (r) => r.last_outbound_date,
          },
          {
            header: "Days since movement",
            thai: "ไม่เคลื่อนไหว (วัน)",
            type: "integer",
            value: (r) => r.days_since_movement,
          },
          { header: "Bucket", thai: "ช่วง", value: (r) => r.bucket },
        ],
      },
    });
  } catch (error) {
    return exportErrorResponse(error);
  }
}
