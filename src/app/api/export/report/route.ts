import type { NextRequest } from "next/server";

import { formatDateCe } from "@/lib/dates";
import { exportExcel } from "@/lib/export";
import { numberParam, rangeParams } from "@/lib/params";
import { periodSummary, type SummaryRow } from "@/lib/queries";
import { formatPieces } from "@/lib/units";

export function GET(request: NextRequest) {
  const raw = Object.fromEntries(request.nextUrl.searchParams);
  const range = rangeParams(raw);
  return exportExcel<SummaryRow>(
    "report",
    "รายงานสรุปสต็อก",
    [
      `${formatDateCe(range.from)} ถึง ${formatDateCe(range.to)}`,
      "หน่วยเป็นชิ้น",
    ],
    [
      { header: "หัวข้อ", value: (row) => row.categoryName },
      { header: "รหัสสินค้า", value: (row) => row.code },
      { header: "ชื่อสินค้า", width: 44, value: (row) => row.name },
      { header: "ยกมา", type: "integer", value: (row) => row.opening },
      { header: "รับเข้า", type: "integer", value: (row) => row.received },
      { header: "เบิกออก", type: "integer", value: (row) => row.issued },
      { header: "ปรับยอด", type: "integer", value: (row) => row.adjusted },
      { header: "คงเหลือ", type: "integer", value: (row) => row.closing },
      {
        header: "คงเหลือ (ลัง/แพ็ค/ชิ้น)",
        width: 26,
        value: (row) => formatPieces(row.closing, row),
      },
    ],
    () =>
      periodSummary({
        ...range,
        categoryId: numberParam(raw.category, 1, 1000),
      }),
  );
}
