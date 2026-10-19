"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  setActivitySchema,
  cancelShipmentSchema,
  createShipmentSchema,
  setStatusSchema,
  setTrackingSchema,
} from "@/features/shipments/schemas";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";

// Shipment server actions. Every one: authorize (staff or admin) -> zod parse -> the user-scoped
// client (RLS applies) -> a database function that checks the caller again -> map errors to Thai.
// The browser never sends a trusted customer, status or actor (docs/simple-flow-contracts.md).

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

function revalidateShipments(issueId?: string) {
  for (const path of [
    "/shipments",
    "/dashboard",
    "/stock",
    "/reports",
    "/portal",
    "/reports/shipment-lines",
    "/portal/shipment-lines",
  ]) {
    revalidatePath(path);
  }
  if (issueId) revalidatePath(`/shipments/${issueId}`);
}

const createdSchema = z.object({ issue_id: z.uuid(), issue_no: z.string() });

export async function createShipmentAction(
  input: unknown,
): Promise<ActionResult<{ issueId: string; issueNo: string }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = createShipmentSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "ship_out", {
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_recipient: value.recipient,
    p_carrier: value.carrier,
    p_tracking: value.tracking,
    p_lines: value.lines.map((line) => ({
      product_id: line.productId,
      qty: line.qty,
    })),
    p_note: value.note,
    p_activity_ref: value.activityRef,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = createdSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateShipments();
  return {
    ok: true,
    data: { issueId: result.data.issue_id, issueNo: result.data.issue_no },
  };
}

export async function setShipmentTrackingAction(
  input: unknown,
): Promise<ActionResult<{ issueNo: string }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = setTrackingSchema.safeParse(input);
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
  const result = z.object({ issue_no: z.string() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateShipments(value.issueId);
  return { ok: true, data: { issueNo: result.data.issue_no } };
}

export async function setShipmentStatusAction(
  input: unknown,
): Promise<ActionResult<{ status: string }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = setStatusSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "set_shipment_status", {
    p_issue_id: value.issueId,
    p_status: value.status,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z.object({ delivery_status: z.string() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateShipments(value.issueId);
  return { ok: true, data: { status: result.data.delivery_status } };
}

export async function cancelShipmentAction(
  input: unknown,
): Promise<ActionResult<{ qtyReturned: number }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = cancelShipmentSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "cancel_shipment", {
    p_issue_id: value.issueId,
    p_reason: value.reason,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z.object({ qty_returned_ea: z.number() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateShipments(value.issueId);
  return { ok: true, data: { qtyReturned: result.data.qty_returned_ea } };
}

export async function setShipmentActivityAction(
  input: unknown,
): Promise<ActionResult<{ activityRef: string | null }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = setActivitySchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "set_shipment_activity", {
    p_issue_id: parsed.data.issueId,
    p_activity_ref: parsed.data.activityRef,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ activity_ref: z.string().nullable() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateShipments(parsed.data.issueId);
  return { ok: true, data: { activityRef: result.data.activity_ref } };
}
