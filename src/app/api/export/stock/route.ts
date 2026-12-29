import type { NextRequest } from "next/server";

import { exportExcel } from "@/lib/export";
import { numberParam, textParam } from "@/lib/params";
import { listProducts, type ProductRow } from "@/lib/queries";
import { formatPieces } from "@/lib/units";

export function GET(request: NextRequest) {
  const raw = Object.fromEntries(request.nextUrl.searchParams);
  const status = textParam(raw.status);
  return exportExcel<ProductRow>(
    "stock",
    "สต็อกคงเหลือ",
    ["ยอด ณ เวลาที่สร้างไฟล์"],
    [
      { header: "หัวข้อ", value: (row) => row.categoryName },
      { header: "รหัสสินค้า", value: (row) => row.code },
      { header: "ชื่อสินค้า", width: 44, value: (row) => row.name },
      { header: "บาร์โค้ด", value: (row) => row.barcode },
      { header: "คงเหลือ (ชิ้น)", type: "integer", value: (row) => row.qty },
      {
        header: "คงเหลือ (ลัง/แพ็ค/ชิ้น)",
        width: 26,
        value: (row) => formatPieces(row.qty, row),
      },
      {
        header: "หมดอายุเร็วสุด",
        type: "date",
        value: (row) => row.nextExpiry,
      },
      {
        header: "หมดอายุแล้ว (ชิ้น)",
        type: "integer",
        value: (row) => row.expiredQty,
      },
      {
        header: "เตือนเมื่อเหลือ (ชิ้น)",
        type: "integer",
        value: (row) => row.lowStockAt || null,
      },
      { header: "หมายเหตุ", width: 30, value: (row) => row.note },
    ],
    () =>
      listProducts({
        q: textParam(raw.q),
        categoryId: numberParam(raw.category, 1, 1000),
        status:
          status === "low" || status === "expiry" || status === "closed"
            ? status
            : null,
      }),
  );
}
