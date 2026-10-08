"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  adjustSchema,
  closeIssueSchema,
  closeReceiptSchema,
  createIssueSchema,
  createReceiptSchema,
  issueSchema,
  lookupLocationSchema,
  lookupProductSchema,
  receiveSchema,
  saveExpectedSchema,
  stockAtSchema,
  suggestFefoSchema,
  transferSchema,
} from "@/features/stock/schemas";
import type {
  AdjustResult,
  FefoSuggestion,
  IssueResult,
  LocationMatch,
  ProductMatch,
  ReceiveResult,
  StockRow,
  TransferResult,
} from "@/features/stock/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { logger } from "@/lib/logger";
import { cleanScan } from "@/lib/qr";
import { createClient } from "@/lib/supabase/server";
import { rpc } from "@/lib/supabase/rpc";

// Stock server actions. Every one: authorize (staff or MFA-verified admin) -> zod parse -> the
// user-scoped client (RLS applies) -> an RPC that checks the caller again -> map errors to Thai.
// The browser never sends a customer id, role or actor that is trusted: the RPCs derive them.

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

function invalid<T>(): ActionResult<T> {
  return fail(actionError("VALIDATION_FAILED"));
}

// The documents change counters and lists on several pages.
function revalidateStock(...paths: string[]) {
  for (const path of ["/receiving", "/issues", "/stock", ...paths]) {
    revalidatePath(path);
  }
}

// ---- receiving ------------------------------------------------------------------------------

export async function createReceiptAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = createReceiptSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "create_inbound_receipt", {
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_supplier_invoice_no: value.supplierInvoiceNo,
    p_activity_ref: value.activityRef,
    p_received_date: value.receivedDate,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return failureFrom(toActionError(error));

  const result = z
    .object({ id: z.uuid(), receipt_no: z.string() })
    .safeParse(data);
  if (!result.success) return failureFrom(actionError("UNKNOWN"));

  revalidateStock();
  return {
    ok: true,
    message: `สร้างใบรับสินค้า ${result.data.receipt_no} แล้ว`,
    data: { id: result.data.id },
  };
}

export async function saveExpectedAction(
  input: unknown,
): Promise<ActionResult<{ lines: number }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = saveExpectedSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "set_receipt_expected", {
    p_receipt_id: value.receiptId,
    p_lines: value.lines.map((line) => ({
      sku: line.sku,
      qty: line.qty,
      ...(line.uom ? { uom: line.uom } : {}),
      ...(line.lotNo ? { lot_no: line.lotNo } : {}),
      ...(line.expiryDate ? { expiry_date: line.expiryDate } : {}),
      ...(line.unitCost
        ? {
            unit_cost: Number(line.unitCost),
            ...(line.costUom ? { cost_uom: line.costUom } : {}),
          }
        : {}),
    })),
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));

  const result = z.object({ lines: z.number() }).safeParse(data);
  revalidatePath(`/receiving/${value.receiptId}`);
  return { ok: true, data: { lines: result.success ? result.data.lines : 0 } };
}

const receiveResultSchema = z.object({
  movement_id: z.number(),
  qty_ea: z.number(),
  balance_after: z.number(),
  lot_id: z.string().nullable(),
  unit_cost: z.number().nullable().optional(),
  value_change: z.number().nullable().optional(),
  serials: z.array(z.string()),
});

export async function receiveStockAction(
  input: unknown,
): Promise<ActionResult<ReceiveResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = receiveSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "receive_stock", {
    p_receipt_id: value.receiptId,
    p_product_id: value.productId,
    p_location_id: value.locationId,
    p_qty: value.qty,
    p_uom: value.uom,
    p_lot_no: value.lotNo,
    p_expiry_date: value.expiryDate,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
    p_serials: value.serials,
    p_generate_serials: value.generateSerials,
    p_unit_cost: value.unitCost === null ? undefined : Number(value.unitCost),
    p_cost_uom: value.unitCost === null ? undefined : value.costUom,
  });
  if (error) return fail(toActionError(error));

  const result = receiveResultSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateStock(`/receiving/${value.receiptId}`);
  return {
    ok: true,
    data: {
      movementId: result.data.movement_id,
      qtyEa: result.data.qty_ea,
      balanceAfter: result.data.balance_after,
      lotId: result.data.lot_id,
      unitCost: result.data.unit_cost ?? null,
      valueChange: result.data.value_change ?? null,
      serials: result.data.serials,
    },
  };
}

export async function closeReceiptAction(
  input: unknown,
): Promise<ActionResult<{ differences: boolean }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = closeReceiptSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "close_inbound_receipt", {
    p_receipt_id: value.receiptId,
    p_discrepancy_note: value.discrepancyNote,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));

  const result = z.object({ differences: z.boolean() }).safeParse(data);
  revalidateStock(`/receiving/${value.receiptId}`);
  return {
    ok: true,
    data: { differences: result.success ? result.data.differences : false },
  };
}

// ---- issuing --------------------------------------------------------------------------------

export async function createIssueAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return failureFrom(auth.error);

  const parsed = createIssueSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "create_outbound_issue", {
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_delivery_doc_no: value.deliveryDocNo,
    p_activity_ref: value.activityRef,
    p_ship_to: value.shipTo,
    p_delivered_date: value.deliveredDate,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return failureFrom(toActionError(error));

  const result = z
    .object({ id: z.uuid(), issue_no: z.string() })
    .safeParse(data);
  if (!result.success) return failureFrom(actionError("UNKNOWN"));

  revalidateStock();
  return {
    ok: true,
    message: `สร้างใบเบิก ${result.data.issue_no} แล้ว`,
    data: { id: result.data.id },
  };
}

const fefoRowSchema = z.object({
  location_id: z.string().nullable(),
  location_code: z.string().nullable(),
  lot_id: z.string().nullable(),
  lot_no: z.string().nullable(),
  expiry_date: z.string().nullable(),
  qty: z.number(),
  shortfall: z.number(),
});

export async function suggestFefoAction(
  input: unknown,
): Promise<ActionResult<FefoSuggestion>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = suggestFefoSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "suggest_fefo", {
    p_issue_id: value.issueId,
    p_product_id: value.productId,
    p_qty_ea: value.qtyEa,
  });
  if (error) return fail(toActionError(error));

  const rows = z.array(fefoRowSchema).safeParse(data);
  if (!rows.success) return fail(actionError("UNKNOWN"));
  return {
    ok: true,
    data: {
      shortfall: rows.data[0]?.shortfall ?? value.qtyEa,
      rows: rows.data
        .filter((row) => row.location_id !== null)
        .map((row) => ({
          locationId: row.location_id,
          locationCode: row.location_code,
          lotId: row.lot_id,
          lotNo: row.lot_no,
          expiryDate: row.expiry_date,
          qty: row.qty,
        })),
    },
  };
}

const issueResultSchema = z.object({
  qty_ea: z.number(),
  override: z.boolean(),
  allocations: z.array(
    z.object({
      movement_id: z.number(),
      location_id: z.string(),
      lot_id: z.string().nullable(),
      qty: z.number(),
      balance_after: z.number(),
    }),
  ),
});

export async function issueStockAction(
  input: unknown,
): Promise<ActionResult<IssueResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "issue_stock", {
    p_issue_id: value.issueId,
    p_product_id: value.productId,
    p_qty: value.qty,
    p_uom: value.uom,
    p_allocations: value.allocations
      ? value.allocations.map((allocation) => ({
          location_id: allocation.locationId,
          lot_id: allocation.lotId,
          qty: allocation.qty,
        }))
      : null,
    p_override_reason: value.overrideReason,
    p_idempotency_key: value.idempotencyKey,
    p_serials: value.serials,
  });
  if (error) return fail(toActionError(error));

  const result = issueResultSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateStock(`/issues/${value.issueId}`);
  return {
    ok: true,
    data: {
      qtyEa: result.data.qty_ea,
      override: result.data.override,
      allocations: result.data.allocations.map((allocation) => ({
        movementId: allocation.movement_id,
        locationId: allocation.location_id,
        lotId: allocation.lot_id,
        qty: allocation.qty,
        balanceAfter: allocation.balance_after,
      })),
    },
  };
}

export async function closeIssueAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = closeIssueSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { error } = await rpc(supabase, "close_outbound_issue", {
    p_issue_id: value.issueId,
    p_delivered_date: value.deliveredDate,
    p_delivery_doc_no: value.deliveryDocNo,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));

  revalidateStock(`/issues/${value.issueId}`, "/reports/client");
  return { ok: true, data: null };
}

// ---- move and adjust ------------------------------------------------------------------------

export async function transferStockAction(
  input: unknown,
): Promise<ActionResult<TransferResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = transferSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "transfer_stock", {
    p_product_id: value.productId,
    p_lot_id: value.lotId,
    p_from_location_id: value.fromLocationId,
    p_to_location_id: value.toLocationId,
    p_qty: value.qty,
    p_idempotency_key: value.idempotencyKey,
    p_serials: value.serials,
  });
  if (error) return fail(toActionError(error));

  const result = z
    .object({ from_balance: z.number(), to_balance: z.number() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateStock();
  return {
    ok: true,
    data: {
      fromBalance: result.data.from_balance,
      toBalance: result.data.to_balance,
    },
  };
}

export async function adjustStockAction(
  input: unknown,
): Promise<ActionResult<AdjustResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = adjustSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "adjust_stock", {
    p_product_id: value.productId,
    p_location_id: value.locationId,
    p_lot_id: value.lotId,
    p_qty_change: value.qtyChange,
    p_reason_code: value.reasonCode,
    p_reason_note: value.reasonNote,
    p_idempotency_key: value.idempotencyKey,
    p_serials: value.serials,
  });
  if (error) return fail(toActionError(error));

  const result = z
    .object({
      balance_after: z.number(),
      damaged_movement_id: z.number().nullable().optional(),
    })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateStock();
  return {
    ok: true,
    data: {
      balanceAfter: result.data.balance_after,
      damagedMoved: result.data.damaged_movement_id != null,
    },
  };
}

// ---- lookups used by the scan screens (read only, RLS applies) ---------------------------------

const PRODUCT_SELECT =
  "id, sku, name, unit, customer_id, qr_code, barcode, is_active, track_lots, track_expiry, track_serial, standard_cost, customers(code), product_uoms(uom, label, qty_per_unit, is_active)";

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  customer_id: string;
  qr_code: string;
  barcode: string | null;
  is_active: boolean;
  track_lots: boolean;
  track_expiry: boolean;
  track_serial: boolean;
  standard_cost: number | null;
  customers: { code: string } | null;
  product_uoms: {
    uom: string;
    label: string;
    qty_per_unit: number;
    is_active: boolean;
  }[];
};

function toProductMatch(
  row: ProductRow,
  matchedUom: string | null,
): ProductMatch {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    customerId: row.customer_id,
    customerCode: row.customers?.code ?? "",
    qrCode: row.qr_code,
    barcode: row.barcode,
    isActive: row.is_active,
    trackLots: row.track_lots,
    trackExpiry: row.track_expiry,
    trackSerial: row.track_serial,
    standardCost: row.standard_cost,
    uoms: row.product_uoms
      .filter((uom) => uom.is_active)
      .map((uom) => ({
        uom: uom.uom,
        label: uom.label,
        qtyPerUnit: uom.qty_per_unit,
      }))
      .sort((a, b) => a.qtyPerUnit - b.qtyPerUnit),
    matchedUom,
  };
}

// Matches a scanned or typed code to products by QR code, barcode, material code or the barcode of
// a pack size. The code is untrusted: it is only ever used as a parameter value. With a customer
// id (a document page) only that customer's products are searched.
export async function lookupProductAction(
  input: unknown,
): Promise<ActionResult<ProductMatch[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = lookupProductSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { code, customerId } = parsed.data;

  const candidates = [...new Set([cleanScan(code), code.trim()])].filter(
    (value) => value.length > 0,
  );
  const supabase = await createClient();
  const found = new Map<string, ProductMatch>();

  for (const candidate of candidates) {
    const searches = (["qr_code", "barcode", "sku"] as const).map((column) => {
      let query = supabase
        .from("products")
        .select(PRODUCT_SELECT)
        .eq(column, candidate)
        .limit(20);
      if (customerId) query = query.eq("customer_id", customerId);
      return query;
    });
    const results = await Promise.all(searches);
    for (const { data, error } of results) {
      if (error) {
        logger.error("stock.lookup_product_failed", error);
        return fail(actionError("UNKNOWN"));
      }
      for (const row of (data ?? []) as unknown as ProductRow[]) {
        if (!found.has(row.id)) found.set(row.id, toProductMatch(row, null));
      }
    }

    let packQuery = supabase
      .from("product_uoms")
      .select(`uom, products!inner(${PRODUCT_SELECT})`)
      .eq("barcode", candidate)
      .limit(20);
    if (customerId)
      packQuery = packQuery.eq("products.customer_id", customerId);
    const { data: packs, error: packError } = await packQuery;
    if (packError) {
      logger.error("stock.lookup_pack_failed", packError);
      return fail(actionError("UNKNOWN"));
    }
    for (const pack of (packs ?? []) as unknown as {
      uom: string;
      products: ProductRow;
    }[]) {
      if (!found.has(pack.products.id)) {
        found.set(pack.products.id, toProductMatch(pack.products, pack.uom));
      }
    }
  }
  return { ok: true, data: [...found.values()] };
}

export async function lookupLocationAction(
  input: unknown,
): Promise<ActionResult<LocationMatch | null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = lookupLocationSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { code, warehouseId } = parsed.data;

  const supabase = await createClient();
  const cleaned = cleanScan(code);
  const searches = (["qr_code", "code"] as const).map((column) => {
    let query = supabase
      .from("locations")
      .select(
        "id, code, qr_code, kind, is_active, warehouse_id, warehouses(code)",
      )
      .eq(column, cleaned)
      .limit(5);
    if (warehouseId) query = query.eq("warehouse_id", warehouseId);
    return query;
  });
  const results = await Promise.all(searches);
  for (const { data, error } of results) {
    if (error) {
      logger.error("stock.lookup_location_failed", error);
      return fail(actionError("UNKNOWN"));
    }
    const row = data?.[0];
    if (row) {
      return {
        ok: true,
        data: {
          id: row.id,
          code: row.code,
          qrCode: row.qr_code,
          kind: row.kind,
          isActive: row.is_active,
          warehouseId: row.warehouse_id,
          warehouseCode: row.warehouses?.code ?? "",
        },
      };
    }
  }
  return { ok: true, data: null };
}

// The stock of one product, per location and lot, for the move and adjust screens.
export async function stockAtAction(
  input: unknown,
): Promise<ActionResult<StockRow[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = stockAtSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const { productId, locationId, warehouseId } = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("v_stock_on_hand")
    .select(
      "location_id, location_code, location_kind, lot_id, lot_no, expiry_date, days_to_expiry, on_hand",
    )
    .eq("product_id", productId)
    .order("expiry_date", { ascending: true, nullsFirst: false })
    .order("location_code")
    .limit(500);
  if (locationId) query = query.eq("location_id", locationId);
  if (warehouseId) query = query.eq("warehouse_id", warehouseId);
  const { data, error } = await query;
  if (error) {
    logger.error("stock.stock_at_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return {
    ok: true,
    data: (data ?? []).flatMap((row) =>
      row.location_id && row.location_code && row.location_kind
        ? [
            {
              locationId: row.location_id,
              locationCode: row.location_code,
              locationKind: row.location_kind,
              lotId: row.lot_id,
              lotNo: row.lot_no,
              expiryDate: row.expiry_date,
              daysToExpiry: row.days_to_expiry,
              onHand: row.on_hand ?? 0,
            },
          ]
        : [],
    ),
  };
}

// The lots of a product, for the adjust screen.
export async function listLotsAction(
  input: unknown,
): Promise<
  ActionResult<{ id: string; lotNo: string; expiryDate: string | null }[]>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z.object({ productId: z.uuid() }).safeParse(input);
  if (!parsed.success) return invalid();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lots")
    .select("id, lot_no, expiry_date")
    .eq("product_id", parsed.data.productId)
    .order("expiry_date", { ascending: true, nullsFirst: false })
    .limit(300);
  if (error) {
    logger.error("stock.list_lots_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return {
    ok: true,
    data: data.map((lot) => ({
      id: lot.id,
      lotNo: lot.lot_no,
      expiryDate: lot.expiry_date,
    })),
  };
}
