"use server";

import {
  MOVEMENTS_PAGE,
  type MovementRow,
} from "@/features/stock/report-types";
import { movementsParamsSchema } from "@/features/stock/schemas";
import { authorizeAction } from "@/lib/auth";
import {
  actionError,
  toActionError,
  type ActionResult,
} from "@/lib/errors";
import { daysBetween } from "@/lib/report-dates";
import { rpc } from "@/lib/supabase/rpc";
import { createClient } from "@/lib/supabase/server";
import { z } from "zod";

const cursorSchema = z.number().int().positive().nullable();

// One page of the movements report (keyset on id, newest first). Asks for one row more than a
// page so the caller knows whether "load more" is needed.
export async function loadMovementsAction(
  filters: unknown,
  cursor: unknown,
): Promise<ActionResult<{ rows: MovementRow[]; hasMore: boolean }>> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = movementsParamsSchema.safeParse(filters);
  const after = cursorSchema.safeParse(cursor);
  if (!parsed.success || !after.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }
  const value = parsed.data;
  const range = daysBetween(value.from, value.to);
  if (range === null || range < 0) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "report_movements", {
    p_from: value.from,
    p_to: value.to,
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_types: value.types && value.types.length > 0 ? value.types : null,
    p_actor_id: value.actorId,
    p_cursor: after.data,
    p_limit: MOVEMENTS_PAGE + 1,
  });
  if (error) return { ok: false, error: toActionError(error) };

  const rows = (data ?? []).map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    movementType: row.movement_type,
    sku: row.sku,
    productName: row.product_name,
    customerCode: row.customer_code,
    warehouseCode: row.warehouse_code,
    locationCode: row.location_code,
    lotNo: row.lot_no,
    expiryDate: row.expiry_date,
    qtyChange: row.qty_change,
    balanceAfter: row.balance_after,
    enteredUom: row.entered_uom,
    enteredQty: row.entered_qty,
    reason: row.reason,
    referenceNo: row.reference_no,
    actorName: row.actor_name,
  }));
  return {
    ok: true,
    data: {
      rows: rows.slice(0, MOVEMENTS_PAGE),
      hasMore: rows.length > MOVEMENTS_PAGE,
    },
  };
}
