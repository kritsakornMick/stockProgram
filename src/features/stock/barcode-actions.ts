"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { withProductPrices } from "@/features/products/prices";
import {
  PRODUCT_SELECT,
  toProductMatch,
  type ProductRow,
} from "@/features/stock/product-match";
import {
  costText,
  dateString,
  idempotencyKey,
  quantity,
} from "@/features/stock/schemas";
import { searchTerm } from "@/features/stock/stock-filters";
import type { CustomerTrackingDefaults } from "@/features/products/tracking-defaults";
import type { ProductMatch } from "@/features/stock/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { bangkokDateString, dateRangeToUtcBounds } from "@/lib/report-dates";
import { createClient } from "@/lib/supabase/server";
import { rpc } from "@/lib/supabase/rpc";
import { uuid } from "@/lib/zod-helpers";

// Barcodes linked at receiving, products created on the spot and the quick receive
// (docs/phase-3b D). Every action: authorize (staff or MFA-verified admin) -> zod parse -> the
// user-scoped client -> an RPC that checks the caller again -> map errors to Thai.

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

const uomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,10}$/)
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const barcodeText = z.string().trim().min(4).max(64);

// ---- search by name or material code ---------------------------------------------------------

const searchSchema = z.object({
  q: z.string().trim().min(1).max(100),
  customerId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export async function searchProductsAction(
  input: unknown,
): Promise<ActionResult<ProductMatch[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const term = searchTerm(parsed.data.q);
  if (term === "") return { ok: true, data: [] };

  const supabase = await createClient();
  let query = supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .or(`sku.ilike.*${term}*,name.ilike.*${term}*`)
    .eq("is_active", true)
    .order("sku")
    .limit(20);
  if (parsed.data.customerId) {
    query = query.eq("customer_id", parsed.data.customerId);
  }
  const { data, error } = await query;
  if (error) {
    logger.error("barcode.search_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return {
    ok: true,
    data: await withProductPrices(
      supabase,
      ((data ?? []) as unknown as ProductRow[]).map((row) =>
        toProductMatch(row, null),
      ),
    ),
  };
}

// ---- link a barcode ---------------------------------------------------------------------------

const linkSchema = z.object({
  productId: uuid,
  barcode: barcodeText,
  uom: uomCode,
  idempotencyKey,
});

export async function linkBarcodeAction(
  input: unknown,
): Promise<ActionResult<{ sku: string; uom: string; barcode: string }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "link_barcode", {
    p_product_id: value.productId,
    p_barcode: value.barcode,
    p_uom: value.uom,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ sku: z.string(), uom: z.string(), barcode: z.string() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidatePath(`/products/${value.productId}`);
  return { ok: true, data: result.data };
}

// ---- create a product on the spot ------------------------------------------------------------

const price = z
  .string()
  .trim()
  .regex(
    /^[0-9]{1,12}(\.[0-9]{1,2})?$/,
    "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง",
  )
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const quickCreateSchema = z.object({
  customerId: uuid,
  sku: z.string().trim().min(1, "กรุณากรอกรหัสสินค้า").max(64),
  name: z.string().trim().min(1, "กรุณากรอกชื่อสินค้า").max(300),
  unit: z
    .string()
    .trim()
    .max(20)
    .optional()
    .transform((value) => (value ? value : "EA")),
  barcode: barcodeText
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  caseUom: uomCode,
  caseQty: z
    .number()
    .int()
    .min(2)
    .max(100000)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  caseBarcode: barcodeText
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  standardCost: costText,
  sellingPrice: price,
  // Only the boxes the user changed; missing = the customer's defaults apply.
  trackLots: z.boolean().optional(),
  trackExpiry: z.boolean().optional(),
  trackSerial: z.boolean().optional(),
  idempotencyKey,
});

export async function quickCreateProductAction(
  input: unknown,
): Promise<ActionResult<{ id: string; sku: string }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = quickCreateSchema.safeParse(input);
  if (!parsed.success) {
    return fail({
      ...actionError("VALIDATION_FAILED"),
      detail: parsed.error.issues[0]?.message,
    });
  }
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "quick_create_product", {
    p_customer_id: value.customerId,
    p_sku: value.sku,
    p_name: value.name,
    p_unit: value.unit,
    p_barcode: value.barcode,
    p_case_uom: value.caseUom,
    p_case_qty: value.caseQty,
    p_case_barcode: value.caseBarcode,
    p_standard_cost:
      value.standardCost === null ? null : Number(value.standardCost),
    p_selling_price:
      value.sellingPrice === null ? null : Number(value.sellingPrice),
    p_idempotency_key: value.idempotencyKey,
    p_track_lots: value.trackLots,
    p_track_expiry: value.trackExpiry,
    p_track_serial: value.trackSerial,
  });
  if (error) return fail(toActionError(error));
  const result = z.object({ id: z.uuid(), sku: z.string() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidatePath("/products");
  return { ok: true, data: result.data };
}

// What a new product of this customer gets for lots, expiry and serials, so the panel can show
// the boxes ticked the way the database will fill them.
export type TrackingDefaultsInfo = {
  customer: CustomerTrackingDefaults;
  serialDefault: boolean;
};

export async function loadTrackingDefaultsAction(
  input: unknown,
): Promise<ActionResult<TrackingDefaultsInfo>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z.object({ customerId: uuid }).safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  const [customer, setting] = await Promise.all([
    supabase
      .from("customers")
      .select("default_track_lots, default_track_expiry, default_track_serial")
      .eq("id", parsed.data.customerId)
      .maybeSingle(),
    supabase
      .from("app_settings")
      .select("value")
      .eq("key", "serial_default_new_products")
      .maybeSingle(),
  ]);
  if (customer.error || !customer.data) return fail(actionError("NOT_FOUND"));
  return {
    ok: true,
    data: {
      customer: {
        defaultTrackLots: customer.data.default_track_lots,
        defaultTrackExpiry: customer.data.default_track_expiry,
        defaultTrackSerial: customer.data.default_track_serial,
      },
      serialDefault: setting.data?.value === true,
    },
  };
}

// ---- quick receive ----------------------------------------------------------------------------

const quickReceiveSchema = z.object({
  productId: uuid,
  warehouseId: uuid,
  locationId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  qty: quantity,
  uom: uomCode,
  lotNo: z
    .string()
    .trim()
    .max(64)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
  expiryDate: dateString
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  unitCost: costText,
  costUom: uomCode,
  // Serial products: the manufacturer's serial numbers, or ask the system to generate them.
  serials: z
    .array(z.string().trim().min(1).max(100))
    .max(1000, "Serial มากเกินไปในครั้งเดียว (สูงสุด 1,000)")
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
  generateSerials: z.boolean().optional().default(false),
  idempotencyKey,
});

export type QuickReceiveResult = {
  movementId: number;
  receiptNo: string;
  qtyEa: number;
  balanceAfter: number;
  unitCost: number | null;
  valueChange: number | null;
  serials: string[];
};

export async function quickReceiveAction(
  input: unknown,
): Promise<ActionResult<QuickReceiveResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = quickReceiveSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const value = parsed.data;

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "quick_receive", {
    p_product_id: value.productId,
    p_warehouse_id: value.warehouseId,
    p_location_id: value.locationId,
    p_qty: value.qty,
    p_uom: value.uom,
    p_lot_no: value.lotNo,
    p_expiry_date: value.expiryDate,
    p_unit_cost: value.unitCost === null ? null : Number(value.unitCost),
    p_idempotency_key: value.idempotencyKey,
    p_cost_uom: value.unitCost === null ? null : value.costUom,
    p_serials: value.serials ?? undefined,
    p_generate_serials: value.generateSerials,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({
      movement_id: z.number(),
      receipt_no: z.string(),
      qty_ea: z.number(),
      balance_after: z.number(),
      unit_cost: z.number().nullable().optional(),
      value_change: z.number().nullable().optional(),
      serials: z.array(z.string()).optional(),
    })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  for (const path of ["/receiving", "/stock", "/dashboard"]) {
    revalidatePath(path);
  }
  return {
    ok: true,
    data: {
      movementId: result.data.movement_id,
      receiptNo: result.data.receipt_no,
      qtyEa: result.data.qty_ea,
      balanceAfter: result.data.balance_after,
      unitCost: result.data.unit_cost ?? null,
      valueChange: result.data.value_change ?? null,
      serials: result.data.serials ?? [],
    },
  };
}

export async function undoQuickReceiveAction(
  input: unknown,
): Promise<ActionResult<{ qtyEa: number }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z
    .object({ movementId: z.number().int(), idempotencyKey })
    .safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "undo_quick_receive", {
    p_movement_id: parsed.data.movementId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z.object({ qty_ea: z.number() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  for (const path of ["/receiving", "/stock", "/dashboard"]) {
    revalidatePath(path);
  }
  return { ok: true, data: { qtyEa: result.data.qty_ea } };
}

// ---- a quick-receive session ------------------------------------------------------------------

export type QuickEntry = {
  movementId: number;
  createdAt: string;
  sku: string;
  name: string;
  unit: string;
  qtyEa: number;
  receiptNo: string;
  undone: boolean;
  canUndo: boolean;
};

export type QuickSession = {
  lastWarehouseId: string | null;
  entries: QuickEntry[];
  closedStale: number;
};

const UNDO_WINDOW_MS = 10 * 60 * 1000;

// Called when the quick-receive screen opens: closes the quick receipts of earlier days that are
// still open, and returns the user's last warehouse and today's entries.
export async function startQuickSessionAction(): Promise<
  ActionResult<QuickSession>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const supabase = await createClient();

  const closed = await rpc(supabase, "close_stale_quick_receipts", {});
  if (closed.error) return fail(toActionError(closed.error));
  const entries = await loadQuickEntries(auth.data.id);
  if (!entries.ok) return fail(entries.error);

  const preference = await supabase
    .from("user_preferences")
    .select("last_warehouse_id")
    .eq("user_id", auth.data.id)
    .maybeSingle();
  return {
    ok: true,
    data: {
      lastWarehouseId: preference.data?.last_warehouse_id ?? null,
      entries: entries.data,
      closedStale: typeof closed.data === "number" ? closed.data : 0,
    },
  };
}

export async function listQuickEntriesAction(): Promise<
  ActionResult<QuickEntry[]>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  return loadQuickEntries(auth.data.id);
}

// Today's quick-receive lines of this user (newest first), with what has been taken back.
async function loadQuickEntries(
  userId: string,
): Promise<ActionResult<QuickEntry[]>> {
  const supabase = await createClient();
  const today = bangkokDateString();
  const bounds = dateRangeToUtcBounds(today, today);
  const startOfDay = bounds?.start ?? new Date(Date.now() - 24 * 3_600_000);
  const { data, error } = await supabase
    .from("stock_movements")
    .select(
      "id, created_at, movement_type, qty_change, reason, reference_id, products(sku, name, unit, track_serial)",
    )
    .eq("actor_id", userId)
    .eq("reference_type", "inbound_receipt")
    .in("movement_type", ["receive", "adjust"])
    .gte("created_at", startOfDay.toISOString())
    .order("id", { ascending: false })
    .limit(100);
  if (error) {
    logger.error("barcode.quick_entries_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  const rows = data ?? [];
  const receiptIds = [
    ...new Set(rows.map((row) => row.reference_id ?? "").filter(Boolean)),
  ];
  const receipts =
    receiptIds.length > 0
      ? await supabase
          .from("inbound_receipts")
          .select("id, receipt_no, kind")
          .in("id", receiptIds)
          .eq("kind", "quick")
      : { data: [] as { id: string; receipt_no: string; kind: string }[] };
  const quick = new Map((receipts.data ?? []).map((r) => [r.id, r.receipt_no]));
  const undoneIds = new Set(
    rows.flatMap((row) => {
      const match = /^ยกเลิกการรับ #(\d+)$/.exec(row.reason ?? "");
      return row.movement_type === "adjust" && match ? [Number(match[1])] : [];
    }),
  );
  const now = Date.now();
  return {
    ok: true,
    data: rows.flatMap((row) => {
      const receiptNo = quick.get(row.reference_id ?? "");
      if (row.movement_type !== "receive" || !receiptNo || !row.products) {
        return [];
      }
      const undone = undoneIds.has(row.id);
      return [
        {
          movementId: row.id,
          createdAt: row.created_at,
          sku: row.products.sku,
          name: row.products.name,
          unit: row.products.unit,
          qtyEa: row.qty_change,
          receiptNo,
          undone,
          // A serial line is taken back with an adjustment that names the serials.
          canUndo:
            !undone &&
            !row.products.track_serial &&
            now - new Date(row.created_at).getTime() <= UNDO_WINDOW_MS,
        },
      ];
    }),
  };
}
