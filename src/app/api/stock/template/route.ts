import { NextResponse } from "next/server";
import { z } from "zod";

import { buildLineTemplate } from "@/features/stock/line-file";
import { authorizeAction } from "@/lib/auth";
import { featureOffResponse } from "@/lib/feature-gate";

// Downloadable .xlsx templates for the expected list of a receipt and for the stock import.
export async function GET(request: Request) {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: 403 });

  const kind = z
    .enum(["expected", "import"])
    .safeParse(new URL(request.url).searchParams.get("kind"));
  if (!kind.success) return NextResponse.json({ ok: false }, { status: 400 });

  if (kind.data === "import") {
    const off = await featureOffResponse("advancedTools");
    if (off) return off;
  }

  const buffer = await buildLineTemplate(kind.data);
  const name =
    kind.data === "expected"
      ? "expected-lines-template.xlsx"
      : "stock-import-template.xlsx";
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
