import { NextResponse } from "next/server";

import {
  buildPreview,
  readImportRequest,
} from "@/features/products/import-service";

// Validates an uploaded product file without writing anything. The browser sends the file again
// to /commit; nothing computed here is trusted later.
const SHOWN_ROWS = 300;

export async function POST(request: Request) {
  const input = await readImportRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }

  const preview = await buildPreview(input.value);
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
    inserts: okRows.filter((row) => row.action === "insert").length,
    updates: okRows.filter((row) => row.action === "update").length,
    // All errors first (they block the import), then the first valid rows for a visual check.
    rows: [...errorRows.slice(0, SHOWN_ROWS), ...okRows.slice(0, SHOWN_ROWS)],
  });
}
