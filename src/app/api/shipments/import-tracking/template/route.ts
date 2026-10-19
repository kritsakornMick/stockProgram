import { NextResponse } from "next/server";

import { buildTrackingTemplate } from "@/features/shipments/tracking-file";
import { authorizeAction } from "@/lib/auth";

// The downloadable .xlsx template of the tracking number import.
export async function GET() {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: 403 });
  const buffer = await buildTrackingTemplate();
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        'attachment; filename="tracking-numbers-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
