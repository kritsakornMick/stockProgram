import "server-only";

import { NextResponse } from "next/server";

import { authorizeAction } from "@/lib/auth";
import {
  buildReportWorkbook,
  MAX_EXPORT_ROWS,
  type WorkbookInput,
} from "@/lib/excel";
import { ERROR_MESSAGES } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

// Shared by every Excel export route (docs/phase-2 B7): the caller must be staff, the data is read
// with the user-scoped client (RLS applies), more than 50,000 rows is refused, and the export is
// written to the audit log before any byte of the file is sent.

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PAGE = 1000;

export class ExportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// PostgREST answers at most 1000 rows per request, so a long result is read page by page.
export async function fetchAllRows<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; rows.length <= MAX_EXPORT_ROWS; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) {
      logger.error("export.read_failed", error);
      throw new ExportError("อ่านข้อมูลไม่สำเร็จ กรุณาลองใหม่", 500);
    }
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) break;
  }
  return rows;
}

export function exportErrorResponse(error: unknown): NextResponse {
  if (error instanceof ExportError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: error.status },
    );
  }
  logger.error("export.failed", error);
  return NextResponse.json(
    { ok: false, error: ERROR_MESSAGES.UNKNOWN },
    { status: 500 },
  );
}

export async function authorizeExport(): Promise<NextResponse | null> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error.message },
      { status: 403 },
    );
  }
  return null;
}

export async function sendWorkbook<Row>(input: {
  fileName: string;
  report: string;
  params: Record<string, Json>;
  rows: readonly Row[];
  workbook: Omit<WorkbookInput<Row>, "rows" | "generatedAt">;
}): Promise<NextResponse> {
  if (input.rows.length > MAX_EXPORT_ROWS) {
    throw new ExportError(ERROR_MESSAGES.EXPORT_TOO_LARGE, 413);
  }

  // The audit log first: if it cannot be written, nothing is exported.
  const supabase = await createClient();
  const { error } = await supabase.rpc("log_export", {
    p_report: input.report,
    p_params: { ...input.params, rows: input.rows.length },
  });
  if (error) {
    logger.error("export.audit_failed", error);
    throw new ExportError(
      "บันทึกประวัติการส่งออกไม่สำเร็จ จึงยังไม่ส่งออกไฟล์",
      500,
    );
  }

  const buffer = await buildReportWorkbook({
    ...input.workbook,
    rows: input.rows,
    generatedAt: new Date(),
  });
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${input.fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}

// Portal exports: the caller must be an active customer user. The data comes from the portal_*
// functions, which take the customer from the session, so only the caller own rows can leave.
export async function authorizeCustomerExport(): Promise<NextResponse | null> {
  const auth = await authorizeAction(["customer"]);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error.message },
      { status: 403 },
    );
  }
  return null;
}
