import { z } from "zod";
import { authorizeFileRequest } from "@/lib/auth";
import { actionError } from "@/lib/errors";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { buildReportWorkbook } from "@/lib/excel";
import { logsSchema } from "@/features/consumers/types";
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const auth = await authorizeFileRequest(["admin", "staff"]);
  if (!auth.ok)
    return Response.json(auth.error, { status: auth.status, headers });
  if (!auth.user.adminRights && !auth.user.consumerAccess)
    return Response.json(actionError("FORBIDDEN"), { status: 403, headers });
  const args = z
    .object({
      p_customer_id: z.uuid(),
      p_reason: z.string().trim().min(5).max(200),
    })
    .safeParse(await request.json().catch(() => null));
  if (!args.success)
    return Response.json(actionError("VALIDATION_FAILED"), {
      status: 400,
      headers,
    });
  const { data, error } = await rpc(
    await createUserDb(),
    "consumer_access_log_export",
    args.data,
  );
  if (error)
    return Response.json(
      actionError(
        error.message === "FORBIDDEN" ? "FORBIDDEN" : "VALIDATION_FAILED",
      ),
      { status: error.message === "FORBIDDEN" ? 403 : 400, headers },
    );
  const parsed = logsSchema.safeParse(data);
  if (!parsed.success)
    return Response.json(actionError("UNKNOWN"), { status: 500, headers });
  const bytes = await buildReportWorkbook({
    sheetName: "บันทึกการเข้าถึง",
    title: "บันทึกการเข้าถึงฐานข้อมูลผู้บริโภค",
    filterLines: ["รหัสผู้ใช้ / วัตถุประสงค์เท่านั้น"],
    generatedAt: new Date(),
    rows: parsed.data,
    columns: [
      { header: "Time", thai: "เวลา", type: "datetime", value: (r) => r.at },
      { header: "User ID", thai: "รหัสผู้ใช้", value: (r) => r.user_id },
      { header: "Action", thai: "การใช้งาน", value: (r) => r.action },
      {
        header: "Rows",
        thai: "จำนวนแถว",
        type: "integer",
        value: (r) => r.row_count,
      },
      { header: "Purpose", thai: "เหตุผล", value: (r) => r.reason },
    ],
  });
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...headers,
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=consumer-access-log.xlsx",
    },
  });
}
