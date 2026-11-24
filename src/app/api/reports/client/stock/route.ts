import { NextResponse } from "next/server";

import {
  authorizeExport,
  exportErrorResponse,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { clientStockParamsSchema } from "@/features/stock/schemas";
import { formatDateCe } from "@/lib/dates";
import { exportFileName } from "@/lib/excel";
import { bangkokDateString } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";
import { formatPackQty } from "@/lib/uom";
import { featureOffResponse } from "@/lib/feature-gate";

// Excel export of the Stock Amount Report: stock per material code and lot as of a date.
export async function GET(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const denied = await authorizeExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = clientStockParamsSchema.safeParse({
    customerId: url.searchParams.get("customer"),
    asOf: url.searchParams.get("asOf") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองรายงานไม่ถูกต้อง" },
      { status: 400 },
    );
  }
  const asOf = parsed.data.asOf ?? bangkokDateString();

  try {
    const supabase = await createClient();
    const customer = await supabase
      .from("customers")
      .select("code")
      .eq("id", parsed.data.customerId)
      .maybeSingle();
    const rows = await fetchAllRows((from, to) =>
      supabase
        .rpc("report_client_stock", {
          p_customer_id: parsed.data.customerId,
          p_as_of: asOf,
        })
        .range(from, to),
    );

    const code = customer.data?.code ?? "CUSTOMER";
    return await sendWorkbook({
      fileName: exportFileName("stock-amount", [code], asOf, asOf),
      report: "client_stock_amount",
      params: { customer: code, as_of: asOf },
      rows,
      workbook: {
        sheetName: "Stock Amount",
        title: `Stock Amount Report · ${code}`,
        filterLines: [`As of end of ${formatDateCe(asOf)} (Asia/Bangkok)`],
        columns: [
          {
            header: "Material Code",
            thai: "รหัสสินค้า",
            value: (r) => r.material_code,
          },
          {
            header: "Material Description",
            thai: "ชื่อสินค้า",
            width: 44,
            value: (r) => r.material_description,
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
            thai: "จำนวน (EA)",
            type: "integer",
            value: (r) => r.qty_ea,
          },
          {
            header: "Qty in packs",
            thai: "จำนวนเป็นลัง",
            value: (r) =>
              formatPackQty(
                r.qty_ea,
                { uom: r.pack_uom, perUnit: r.pack_qty_per_unit },
                r.unit,
              ),
          },
          {
            header: "Damaged (EA)",
            thai: "ชำรุด (EA)",
            type: "integer",
            value: (r) => r.qty_damaged_ea,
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
