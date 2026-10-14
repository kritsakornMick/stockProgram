import { NextResponse } from "next/server";

import { buildShipmentTemplate } from "@/features/shipments/shipment-file";
import { authorizeAction } from "@/lib/auth";

// The downloadable .xlsx template of the shipment import.
export async function GET() {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: 403 });
  const buffer = await buildShipmentTemplate();
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="shipments-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
