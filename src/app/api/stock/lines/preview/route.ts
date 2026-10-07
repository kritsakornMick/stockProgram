import { NextResponse } from "next/server";

import {
  buildLinePreview,
  readLineRequest,
} from "@/features/stock/line-service";

// Checks an uploaded file without writing anything. The expected-list screen fills its table with
// the valid rows; the stock import sends the same file again to /api/stock/import/commit.
const SHOWN_ROWS = 300;

export async function POST(request: Request) {
  const input = await readLineRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }
  const preview = await buildLinePreview(input.value);
  if (!preview.ok) {
    return NextResponse.json(
      { ok: false, error: preview.error },
      { status: 422 },
    );
  }

  const errorRows = preview.rows.filter((row) => row.errors.length > 0);
  const okRows = preview.rows.filter((row) => row.errors.length === 0);
  return NextResponse.json({
    ok: true,
    headerErrors: preview.headerErrors,
    total: preview.rows.length,
    valid: okRows.length,
    errorCount: errorRows.length,
    // Errors first (they block saving), then the first valid rows for a visual check.
    rows: [...errorRows.slice(0, SHOWN_ROWS), ...okRows.slice(0, SHOWN_ROWS)],
    // Every valid line, so the expected-list editor can take them over.
    lines: errorRows.length === 0 ? okRows : [],
  });
}
