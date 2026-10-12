"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  approveCountSchema,
  cancelCountSchema,
  countIdSchema,
  countLineSchema,
  createCountSchema,
  splitCodes,
  submitCountSchema,
} from "@/features/counts/schemas";
import type {
  CountedLine,
  CountProgress,
  UncountedRow,
} from "@/features/counts/types";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { logger } from "@/lib/logger";

// Count server actions. Every one: authorize (staff, or an admin with the second step for the
// approval) -> zod parse -> the user-scoped client (RLS applies) -> an RPC that checks the caller
// again -> map errors to Thai. The browser never sends the system quantity, the actor or a status.

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

function invalid<T>(): ActionResult<T> {
  return fail(actionError("VALIDATION_FAILED"));
}

function revalidateCounts(countId?: string) {
  for (const path of ["/counts", "/dashboard", "/stock"]) revalidatePath(path);
  if (countId) revalidatePath(`/counts/${countId}`);
}

// ---- create ---------------------------------------------------------------------------------

// The form of "นับสต็อกใหม่". Location codes and SKUs are typed as text and turned into ids here,
// with the user's own client, so a code of another warehouse or another owner simply is not found.
export async function createCountAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);
  const parsed = createCountSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;
  const supabase = await createUserDb();

  let scope: Record<string, unknown> = { type: "all" };
  if (value.scopeType === "locations") {
    const wanted = splitCodes(value.locationCodes).map((code) =>
      code.toUpperCase(),
    );
    const { data, error } = await supabase
      .from("locations")
      .select("id, code")
      .eq("warehouse_id", value.warehouseId)
      .in("code", wanted)
      .limit(600);
    if (error) {
      logger.error("counts.resolve_locations_failed", error);
      return failureFrom(actionError("UNKNOWN"));
    }
    const found = new Set(data.map((row) => row.code));
    const missing = wanted.filter((code) => !found.has(code));
    if (missing.length > 0) {
      return {
        ok: false,
        fieldErrors: {
          locationCodes: `ไม่พบตำแหน่งในคลังนี้: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`,
        },
      };
    }
    scope = { type: "locations", location_ids: data.map((row) => row.id) };
  } else if (value.scopeType === "products") {
    const wanted = splitCodes(value.skus);
    const { data, error } = await supabase
      .from("products")
      .select("id, sku")
      .eq("customer_id", value.customerId)
      .in("sku", wanted)
      .limit(600);
    if (error) {
      logger.error("counts.resolve_products_failed", error);
      return failureFrom(actionError("UNKNOWN"));
    }
    const found = new Set(data.map((row) => row.sku));
    const missing = wanted.filter((code) => !found.has(code));
    if (missing.length > 0) {
      return {
        ok: false,
        fieldErrors: {
          skus: `ไม่พบรหัสสินค้าของเจ้าของสินค้านี้: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`,
        },
      };
    }
    scope = { type: "products", product_ids: data.map((row) => row.id) };
  }

  const { data, error } = await rpc(supabase, "create_stock_count", {
    p_warehouse_id: value.warehouseId,
    p_scope: scope as never,
    p_blind: value.blind,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return failureFrom(toActionError(error));
  const result = z
    .object({ id: z.uuid(), count_no: z.string() })
    .safeParse(data);
  if (!result.success) return failureFrom(actionError("UNKNOWN"));
  revalidateCounts();
  return {
    ok: true,
    message: `สร้างใบนับสต็อก ${result.data.count_no} แล้ว`,
    data: { id: result.data.id, countNo: result.data.count_no },
  };
}

// ---- counting -------------------------------------------------------------------------------

const lineResultSchema = z.object({
  line_id: z.string(),
  counted_qty: z.number(),
  recount: z.boolean(),
  system_qty: z.number().optional(),
  delta: z.number().optional(),
});

export type CountLineResult = {
  lineId: string;
  countedQty: number;
  recount: boolean;
  // Only a count that is not blind answers with these.
  systemQty: number | null;
  delta: number | null;
};

export async function submitCountLineAction(
  input: unknown,
): Promise<ActionResult<CountLineResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = countLineSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "submit_count_line", {
    p_count_id: value.countId,
    p_product_id: value.productId,
    p_location_id: value.locationId,
    p_lot_id: value.lotId,
    p_counted_qty: value.countedQty,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = lineResultSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidatePath(`/counts/${value.countId}`);
  return {
    ok: true,
    data: {
      lineId: result.data.line_id,
      countedQty: result.data.counted_qty,
      recount: result.data.recount,
      systemQty: result.data.system_qty ?? null,
      delta: result.data.delta ?? null,
    },
  };
}

export async function listCountLinesAction(
  input: unknown,
): Promise<ActionResult<CountedLine[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = countIdSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  let query = supabase
    .from("v_stock_count_lines")
    .select(
      "id, product_id, sku, product_name, unit, location_id, location_code, lot_id, lot_no, counted_qty, zero_confirmed, counted_at",
    )
    .eq("count_id", parsed.data.countId)
    .eq("superseded", false)
    .order("counted_at", { ascending: false })
    .limit(300);
  if (parsed.data.locationId) {
    query = query.eq("location_id", parsed.data.locationId);
  }
  const { data, error } = await query;
  if (error) {
    logger.error("counts.list_lines_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return {
    ok: true,
    data: data.flatMap((row) =>
      row.id &&
      row.product_id &&
      row.sku &&
      row.location_id &&
      row.location_code &&
      row.counted_qty !== null &&
      row.counted_at
        ? [
            {
              id: row.id,
              productId: row.product_id,
              sku: row.sku,
              productName: row.product_name ?? "",
              unit: row.unit ?? "",
              locationId: row.location_id,
              locationCode: row.location_code,
              lotId: row.lot_id,
              lotNo: row.lot_no,
              countedQty: row.counted_qty,
              zeroConfirmed: row.zero_confirmed ?? false,
              countedAt: row.counted_at,
            },
          ]
        : [],
    ),
  };
}

export async function countProgressAction(
  input: unknown,
): Promise<ActionResult<CountProgress>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = countIdSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "count_progress", {
    p_count_id: parsed.data.countId,
  });
  if (error) return fail(toActionError(error));
  const row = data?.[0];
  if (!row) return fail(actionError("NOT_FOUND"));
  return {
    ok: true,
    data: {
      locationsTotal: Number(row.locations_total),
      locationsDone: Number(row.locations_done),
      linesCounted: Number(row.lines_counted),
      linesUncounted: Number(row.lines_uncounted),
    },
  };
}

export async function listUncountedAction(
  input: unknown,
): Promise<ActionResult<UncountedRow[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = countIdSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "count_uncounted", {
    p_count_id: parsed.data.countId,
  });
  if (error) return fail(toActionError(error));
  return {
    ok: true,
    data: (data ?? []).slice(0, 200).map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      productName: row.product_name,
      locationId: row.location_id,
      locationCode: row.location_code,
      lotId: row.lot_id,
      lotNo: row.lot_no,
    })),
  };
}

// ---- submit, approve, cancel ----------------------------------------------------------------

export async function submitStockCountAction(
  input: unknown,
): Promise<ActionResult<{ lines: number; zeroed: number }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = submitCountSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "submit_stock_count", {
    p_count_id: value.countId,
    p_idempotency_key: value.idempotencyKey,
    p_confirm_uncounted_zero: value.confirmUncountedZero,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ lines: z.number(), zeroed: z.number() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateCounts(value.countId);
  return { ok: true, data: result.data };
}

export async function approveStockCountAction(
  input: unknown,
): Promise<
  ActionResult<{ adjustedLines: number; unitsOver: number; unitsShort: number }>
> {
  // The approval needs an admin whose session passed the second step; the database checks it too.
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return fail(auth.error);
  const parsed = approveCountSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "approve_stock_count", {
    p_count_id: parsed.data.countId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({
      adjusted_lines: z.number(),
      units_over: z.number(),
      units_short: z.number(),
    })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateCounts(parsed.data.countId);
  return {
    ok: true,
    data: {
      adjustedLines: result.data.adjusted_lines,
      unitsOver: result.data.units_over,
      unitsShort: result.data.units_short,
    },
  };
}

export async function cancelStockCountAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(["admin"], { mfa: true });
  if (!auth.ok) return fail(auth.error);
  const parsed = cancelCountSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        ...actionError("REASON_REQUIRED"),
        detail: parsed.error.issues[0]?.message,
      },
    };
  }
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "cancel_stock_count", {
    p_count_id: parsed.data.countId,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateCounts(parsed.data.countId);
  return { ok: true, data: null };
}
