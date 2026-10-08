import { NextResponse } from "next/server";
import { z } from "zod";

import {
  authorizeCustomerExport,
  exportErrorResponse,
  ExportError,
  sendWorkbook,
} from "@/features/stock/export-service";
import { MAX_EXPORT_ROWS } from "@/lib/excel";
import { formatDateCe } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { bangkokDateString } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

type StockRow =
  Database["public"]["Functions"]["portal_stock"]["Returns"][number];

const paramsSchema = z.object({ q: z.string().trim().max(100).optional() });
const PAGE = 200;

// Excel export of the brand owner's own Stock Amount Report (current stock per material code and
// lot). The customer comes from the session inside portal_stock; no id is accepted from the URL.
export async function GET(request: Request) {
  const denied = await authorizeCustomerExport();
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = paramsSchema.safeParse({
    q: url.searchParams.get("q") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "ตัวกรองไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  try {
    const supabase = await createClient();
    // portal_stock pages by cursor (the sort key of the last row).
    const rows: StockRow[] = [];
    let cursor: string | undefined;
    while (rows.length <= MAX_EXPORT_ROWS) {
      const { data, error } = await supabase.rpc("portal_stock", {
        p_search: parsed.data.q || undefined,
        p_cursor: cursor,
        p_limit: PAGE,
      });
      if (error) {
        logger.error("portal.export_failed", error);
        throw new ExportError("อ่านข้อมูลไม่สำเร็จ กรุณาลองใหม่", 500);
      }
      rows.push(...data);
      if (data.length < PAGE) break;
      cursor = data[data.length - 1]?.sort_key;
    }

    const today = bangkokDateString();
    return await sendWorkbook({
      fileName: `stock-amount_${today.replaceAll("-", "")}.xlsx`,
      report: "portal_stock_amount",
      params: { as_of: today, search: parsed.data.q ?? null },
      rows,
      workbook: {
        sheetName: "Stock Amount",
        title: "Stock Amount Report",
        filterLines: [`As of ${formatDateCe(today)} (Asia/Bangkok)`],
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
            value: (r) => r.pack_display,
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
