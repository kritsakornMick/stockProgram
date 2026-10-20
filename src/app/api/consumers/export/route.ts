import { authorizeFileRequest } from "@/lib/auth";
import { createUserDb } from "@/lib/db/server";
import { rpc } from "@/lib/db/rpc";
import { actionError, ERROR_MESSAGES } from "@/lib/errors";
import { consumerExportRequest } from "@/features/consumers/requests";
import { exportSchema } from "@/features/consumers/types";
import { buildConsumerWorkbook } from "@/features/consumers/export";

export async function POST(request: Request) {
  const headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  const auth = await authorizeFileRequest(["admin", "staff", "customer"]);
  if (!auth.ok)
    return Response.json(auth.error, { status: auth.status, headers });
  const parsed = consumerExportRequest.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json(actionError("VALIDATION_FAILED"), {
      status: 400,
      headers,
    });
  const args = parsed.data;
  if (
    (auth.user.role === "customer" && args.p_customer_id !== null) ||
    (auth.user.role !== "customer" &&
      !auth.user.adminRights &&
      !auth.user.consumerAccess)
  )
    return Response.json(actionError("FORBIDDEN"), { status: 403, headers });
  const { data, error } = await rpc(
    await createUserDb(),
    "consumer_export",
    args,
  );
  if (error) {
    const code = Object.hasOwn(ERROR_MESSAGES, error.message)
      ? (error.message as keyof typeof ERROR_MESSAGES)
      : "UNKNOWN";
    return Response.json(actionError(code), {
      status: code === "FORBIDDEN" ? 403 : 400,
      headers,
    });
  }
  const result = exportSchema.safeParse(data);
  if (!result.success)
    return Response.json(actionError("UNKNOWN"), { status: 500, headers });
  const buffer = await buildConsumerWorkbook(
    result.data,
    {
      brand: args.p_customer_id,
      from: args.p_from,
      to: args.p_to,
      channel: args.p_channel,
      tag: args.p_tag_id,
      text: "",
    },
    args.p_reveal,
  );
  return new Response(new Uint8Array(buffer), {
    headers: {
      ...headers,
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=consumer-report.xlsx",
    },
  });
}
