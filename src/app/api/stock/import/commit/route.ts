import { NextResponse } from "next/server";

import {
  commitStockImport,
  readLineRequest,
} from "@/features/stock/line-service";
import { revalidatePath } from "next/cache";
import { featureOffResponse } from "@/lib/feature-gate";

// Imports opening stock from a file. The file is parsed and checked again here; the browser
// preview is never trusted. The database function is all-or-nothing and idempotent.
export async function POST(request: Request) {
  const off = await featureOffResponse("advancedTools");
  if (off) return off;
  const input = await readLineRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }
  const result = await commitStockImport(input.value);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error.message, detail: result.error.detail },
      { status: result.status },
    );
  }
  revalidatePath("/stock");
  revalidatePath("/receiving");
  return NextResponse.json({
    ok: true,
    receiptId: result.receiptId,
    receiptNo: result.receiptNo,
    rows: result.rows,
    qtyEa: result.qtyEa,
  });
}
