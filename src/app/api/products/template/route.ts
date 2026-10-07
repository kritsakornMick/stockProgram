import { NextResponse } from "next/server";

import { buildTemplate } from "@/features/products/import-parser";
import { authorizeAction } from "@/lib/auth";

// The downloadable import template (.xlsx, Thai headers, one example row). Staff only.
export async function GET() {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const buffer = await buildTemplate();
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        'attachment; filename="product-import-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
