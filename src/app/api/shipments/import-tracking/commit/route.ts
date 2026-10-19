import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import {
  commitTrackingImport,
  readTrackingImportRequest,
} from "@/features/shipments/tracking-import-service";

// Saves the tracking numbers of a file. The file is parsed and checked again here (the browser
// preview is never trusted); the database function is all or nothing and idempotent.
export async function POST(request: Request) {
  const input = await readTrackingImportRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }
  const result = await commitTrackingImport(input.value);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error, rows: result.rows },
      { status: result.status },
    );
  }
  for (const path of ["/shipments", "/dashboard", "/portal"]) {
    revalidatePath(path);
  }
  return NextResponse.json({
    ok: true,
    count: result.count,
    shipped: result.shipped,
    corrected: result.corrected,
    unchanged: result.unchanged,
  });
}
