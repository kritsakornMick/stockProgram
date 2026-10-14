import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import {
  commitShipmentImport,
  readShipmentImportRequest,
} from "@/features/shipments/shipment-service";

// Imports shipments from a file. The file is parsed and checked again here; the browser preview is
// never trusted. The database function is all-or-nothing and idempotent.
export async function POST(request: Request) {
  const input = await readShipmentImportRequest(request);
  if (!input.ok) {
    return NextResponse.json(
      { ok: false, error: input.failure.error.message },
      { status: input.failure.status },
    );
  }
  const result = await commitShipmentImport(input.value);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error.message, detail: result.error.detail },
      { status: result.status },
    );
  }
  for (const path of ["/shipments", "/dashboard", "/stock", "/reports"]) {
    revalidatePath(path);
  }
  return NextResponse.json({
    ok: true,
    shipments: result.shipments,
    issueNos: result.issueNos,
  });
}
