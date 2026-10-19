"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { parseIssueNoScan } from "@/features/shipments/scan-codes";
import {
  SUGGESTIONS,
  countShippedToday,
  listScanShipments,
  loadUnscanned,
} from "@/features/shipments/scan-queries";
import type { ScanShipment } from "@/features/shipments/scan-types";
import { carrierSchema, trackingSchema } from "@/features/shipments/schemas";
import { authorizeAction } from "@/lib/auth";
import { isCarrierCode } from "@/lib/carriers";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import { uuid } from "@/lib/zod-helpers";

// Server actions of the dispatch scan screen (/shipments/scan). Each one: authorize (staff or
// admin) -> zod parse -> the user-scoped client (RLS applies) -> existing database functions
// (shipments_list, set_shipment_tracking). The browser never sends a trusted status or customer.

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

const findSchema = z.object({ q: z.string().trim().min(1).max(100) });

// Step 1: a scanned slip (the issue number: exactly that shipment) or a typed part of the recipient
// name, phone or issue number (suggestions). Waiting shipments first, then shipped ones.
export async function findShipmentsAction(
  input: unknown,
): Promise<ActionResult<{ shipments: ScanShipment[]; exact: boolean }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = findSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));

  const issueNo = parseIssueNoScan(parsed.data.q);
  const found = await listScanShipments(
    issueNo ?? parsed.data.q,
    null,
    SUGGESTIONS,
    ["pending", "shipped"],
  );
  if (!found) return fail(actionError("UNKNOWN"));
  const shipments = issueNo
    ? found.filter((shipment) => shipment.issueNo === issueNo)
    : found;
  return { ok: true, data: { shipments, exact: issueNo !== null } };
}

const unscannedSchema = z.object({ customerId: uuid.nullable() });

export async function loadUnscannedAction(
  input: unknown,
): Promise<ActionResult<{ shipments: ScanShipment[]; truncated: boolean }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = unscannedSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const loaded = await loadUnscanned(parsed.data.customerId);
  if (!loaded) return fail(actionError("UNKNOWN"));
  return { ok: true, data: loaded };
}

const bindSchema = z.object({
  issueId: uuid,
  carrier: carrierSchema.refine(isCarrierCode, "กรุณาเลือกขนส่ง"),
  tracking: trackingSchema,
  idempotencyKey: uuid,
});

// Step 2: tie the scanned label number to the shipment (set_shipment_tracking: refuses a number
// that another live shipment already has, TRACKING_ALREADY_USED).
export async function bindTrackingAction(input: unknown): Promise<
  ActionResult<{
    issueNo: string;
    tracking: string;
    todayCount: number;
  }>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = bindSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "set_shipment_tracking", {
    p_issue_id: value.issueId,
    p_carrier: value.carrier,
    p_tracking: value.tracking,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ issue_no: z.string(), carrier_tracking_no: z.string() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));

  for (const path of ["/shipments", "/dashboard", "/portal"]) {
    revalidatePath(path);
  }
  revalidatePath(`/shipments/${value.issueId}`);
  return {
    ok: true,
    data: {
      issueNo: result.data.issue_no,
      tracking: result.data.carrier_tracking_no,
      todayCount: await countShippedToday(),
    },
  };
}
