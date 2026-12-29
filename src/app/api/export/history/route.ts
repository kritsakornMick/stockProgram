import type { NextRequest } from "next/server";

import { formatDateCe } from "@/lib/dates";
import { exportExcel } from "@/lib/export";
import { KIND_LABELS } from "@/lib/kinds";
import { kindParam, numberParam, rangeParams, textParam } from "@/lib/params";
import { listMovements, type MovementRow } from "@/lib/queries";
import { formatPieces } from "@/lib/units";

export function GET(request: NextRequest) {
  const raw = Object.fromEntries(request.nextUrl.searchParams);
  const range = rangeParams(raw);
  const kind = kindParam(raw.kind);
  return exportExcel<MovementRow>(
    "history",
    kind ? `ประวัติ${KIND_LABELS[kind]}` : "ประวัติการเคลื่อนไหว",
    [`${formatDateCe(range.from)} ถึง ${formatDateCe(range.to)}`],
    [
      { header: "เวลา", type: "datetime", width: 18, value: (row) => row.at },
      { header: "เลขที่", value: (row) => row.docNo },
      { header: "ประเภท", value: (row) => KIND_LABELS[row.kind] },
      { header: "หัวข้อ", value: (row) => row.categoryName },
      { header: "รหัสสินค้า", value: (row) => row.code },
      { header: "ชื่อสินค้า", width: 44, value: (row) => row.name },
      { header: "วันหมดอายุ", type: "date", value: (row) => row.expiry },
      { header: "จำนวน (ชิ้น)", type: "integer", value: (row) => row.qty },
      {
        header: "จำนวน (ลัง/แพ็ค/ชิ้น)",
        width: 24,
        // The sign is in the column before this one.
        value: (row) => formatPieces(Math.abs(row.qty), row),
      },
      {
        header: "คงเหลือหลังรายการ (ชิ้น)",
        type: "integer",
        value: (row) => row.balanceAfter,
      },
      { header: "รับจาก / เบิกให้", width: 30, value: (row) => row.party },
      { header: "หมายเหตุ", width: 30, value: (row) => row.note },
      { header: "ผู้ทำรายการ", value: (row) => row.by },
    ],
    () =>
      listMovements({
        ...range,
        kind,
        categoryId: numberParam(raw.category, 1, 1000),
        q: textParam(raw.q),
      }),
  );
}
