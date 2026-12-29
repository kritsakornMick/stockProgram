import "server-only";

import { allowedUser } from "@/lib/auth";
import {
  buildReportWorkbook,
  MAX_EXPORT_ROWS,
  type ExcelColumn,
} from "@/lib/excel";
import { GENERAL_ERROR } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { bangkokDateString } from "@/lib/report-dates";

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function excelResponse(buffer: Buffer, fileName: string): Response {
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}

// One Excel report: signed-in people only; the file is refused, not cut short, when it is too long.
export async function exportExcel<Row>(
  name: string,
  title: string,
  filterLines: string[],
  columns: ExcelColumn<Row>[],
  load: () => Promise<Row[]>,
): Promise<Response> {
  if (!(await allowedUser())) {
    return Response.json(
      { error: "หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่" },
      { status: 401 },
    );
  }
  try {
    const rows = await load();
    if (rows.length > MAX_EXPORT_ROWS) {
      return Response.json(
        { error: "ข้อมูลเกิน 50,000 แถว กรุณาเลือกช่วงวันที่ให้สั้นลง" },
        { status: 413 },
      );
    }
    const buffer = await buildReportWorkbook({
      sheetName: title,
      title,
      filterLines,
      generatedAt: new Date(),
      columns,
      rows,
    });
    return excelResponse(buffer, `${name}_${bangkokDateString()}.xlsx`);
  } catch (error) {
    logger.error("export.failed", error);
    return Response.json({ error: GENERAL_ERROR }, { status: 500 });
  }
}
