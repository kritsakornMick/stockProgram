import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import {
  buildPreview,
  commitImport,
  readImportRequest,
} from "@/features/products/import-service";

// Imports a product file all-or-nothing. The file is parsed and validated again here; any error
// in any row blocks the whole import (the database RPC re-checks every rule too).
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
  if (
    preview.headerErrors.length > 0 ||
    preview.rows.some((row) => row.errors.length > 0)
  ) {
    return NextResponse.json(
      { ok: false, error: "ไฟล์ยังมีแถวที่ผิด กรุณาแก้ไขแล้วลองใหม่" },
      { status: 422 },
    );
  }
  if (preview.rows.length === 0) {
    return NextResponse.json(
      { ok: false, error: "ไม่พบแถวข้อมูลในไฟล์" },
      { status: 422 },
    );
  }

  const result = await commitImport(input.value, preview.rowsWithValues);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error.message, detail: result.error.detail },
      { status: 422 },
    );
  }

  revalidatePath("/products");
  return NextResponse.json({
    ok: true,
    inserted: result.inserted,
    updated: result.updated,
  });
}
