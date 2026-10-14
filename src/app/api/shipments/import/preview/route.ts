import { NextResponse } from "next/server";

import {
  buildShipmentPreview,
  readShipmentImportRequest,
} from "@/features/shipments/shipment-service";

// Checks an uploaded shipment file without writing anything.
const SHOWN_ROWS = 300;

export async function POST(request: Request) {
  const input = await readShipmentImportRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }
  const built = await buildShipmentPreview(input.value);
  if (!built.ok) {
    return NextResponse.json(
      { ok: false, error: built.error },
      { status: 422 },
    );
  }
  const { preview } = built;
  const errorRows = preview.rows.filter((row) => row.errors.length > 0);
  const okRows = preview.rows.filter((row) => row.errors.length === 0);
  return NextResponse.json({
    ok: true,
    headerErrors: preview.headerErrors,
    total: preview.rows.length,
    valid: okRows.length,
    errorCount: errorRows.length,
    shipments: preview.shipments,
    shortages: preview.shortages,
    rows: [...errorRows.slice(0, SHOWN_ROWS), ...okRows.slice(0, SHOWN_ROWS)],
  });
}
