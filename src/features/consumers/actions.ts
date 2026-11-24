"use server";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import {
  actionError,
  ERROR_MESSAGES,
  toActionError,
  type ActionResult,
} from "@/lib/errors";
import type { Json } from "@/types/database";
import { consumerRequest } from "./requests";
import { getFeatures } from "@/lib/features.server";
import { MAX_FILE_BYTES, readTableFile } from "@/lib/table-file";

// Raw database error messages may contain PII. Only registered codes reach the shared mapper/logger.
function safeError(error: { message: string }) {
  return Object.hasOwn(ERROR_MESSAGES, error.message)
    ? toActionError({ message: error.message })
    : actionError("UNKNOWN");
}
export async function consumerAction(
  input: unknown,
): Promise<ActionResult<Json>> {
  const auth = await authorizeAction(["admin", "staff", "customer"]);
  if (!auth.ok) return auth;
  const parsed = consumerRequest.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  const { op, args } = parsed.data;
  const portalReads = [
    "consumer_report",
    "consumer_search",
    "consumer_tags_list",
    "consumer_get",
    "consumer_reveal",
  ];
  if (
    auth.data.role === "customer" &&
    (!portalReads.includes(op) ||
      ("p_customer_id" in args && args.p_customer_id !== null))
  )
    return { ok: false, error: actionError("FORBIDDEN") };
  if (
    auth.data.role !== "customer" &&
    !auth.data.adminRights &&
    !auth.data.consumerAccess
  )
    return { ok: false, error: actionError("FORBIDDEN") };
  const client = await createUserDb();
  const { data, error } = await rpc(client, op, args);
  if (error) return { ok: false, error: safeError(error) };
  return { ok: true, data };
}
export async function parseConsumerFileAction(
  input: FormData,
): Promise<ActionResult<string[][]>> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return auth;
  if (!(await getFeatures()).consumers)
    return { ok: false, error: actionError("FEATURE_DISABLED") };
  if (!auth.data.adminRights && !auth.data.consumerAccess)
    return { ok: false, error: actionError("FORBIDDEN") };
  if (auth.data.isDemoAccount)
    return { ok: false, error: actionError("DEMO_READ_ONLY") };
  const file = input.get("file");
  if (!(file instanceof File) || file.size > MAX_FILE_BYTES)
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  const result = await readTableFile(
    file.name,
    new Uint8Array(await file.arrayBuffer()),
  );
  if (!result.ok || result.table.length < 2 || result.table.length > 20001)
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  return { ok: true, data: result.table };
}
