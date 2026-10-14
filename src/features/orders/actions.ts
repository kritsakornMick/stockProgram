"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  cancelSchema,
  createOrderSchema,
  lookupOrderSchema,
  packSchema,
  pickSchema,
  receiveReturnSchema,
  shipSchema,
  unpickSchema,
} from "@/features/orders/schemas";
import type {
  AvailableRow,
  LocationOption,
  OrderBrief,
  ProductHit,
  ReturnableOrder,
} from "@/features/orders/types";
import { loadProductPrices, priceOf } from "@/features/products/prices";
import { searchFilter } from "@/features/products/search";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { cleanScan } from "@/lib/qr";
import { uuid } from "@/lib/zod-helpers";

// Order server actions. Every one: authorize (staff, or an admin with the second step) -> zod parse
// -> the user-scoped client (RLS applies) -> an RPC that checks the caller again -> map errors to
// Thai. The browser never sends a trusted customer id, price source, status or actor.

const STAFF = ["admin", "staff"] as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

function invalid<T>(): ActionResult<T> {
  return fail(actionError("VALIDATION_FAILED"));
}

function revalidateOrders(orderId?: string) {
  for (const path of ["/orders", "/dashboard", "/pack", "/ship", "/stock"]) {
    revalidatePath(path);
  }
  if (orderId) revalidatePath(`/orders/${orderId}`);
}

// ---- create ---------------------------------------------------------------------------------

export async function createOrderAction(
  input: unknown,
): Promise<
  ActionResult<{ id: string; orderNo: string; trackingCode: string }>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = createOrderSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "create_order", {
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_order_no: value.orderNo,
    p_recipient: value.recipient,
    p_note: value.note,
    p_items: value.items.map((item) => ({
      product_id: item.productId,
      qty: item.qty,
      ...(item.uom ? { uom: item.uom } : {}),
      ...(item.unitPrice ? { unit_price: item.unitPrice } : {}),
    })),
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ id: z.uuid(), order_no: z.string(), tracking_code: z.string() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateOrders();
  return {
    ok: true,
    data: {
      id: result.data.id,
      orderNo: result.data.order_no,
      trackingCode: result.data.tracking_code,
    },
  };
}

// ---- pick, pack, ship, cancel ----------------------------------------------------------------

const pickResultSchema = z.object({
  pick_id: z.string(),
  picked_qty: z.number(),
  remaining: z.number(),
  balance_after: z.number(),
  override: z.boolean(),
  revenue: z.number().nullable().optional(),
});

export type PickResult = {
  pickId: string;
  pickedQty: number;
  remaining: number;
  balanceAfter: number;
  override: boolean;
};

export async function pickItemAction(
  input: unknown,
): Promise<ActionResult<PickResult>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = pickSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "pick_item", {
    p_order_item_id: value.orderItemId,
    p_location_id: value.locationId,
    p_lot_id: value.lotId,
    p_qty: value.qty,
    p_idempotency_key: value.idempotencyKey,
    p_override_reason: value.overrideReason,
    p_serials: value.serials ?? undefined,
  });
  if (error) return fail(toActionError(error));
  const result = pickResultSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateOrders();
  return {
    ok: true,
    data: {
      pickId: result.data.pick_id,
      pickedQty: result.data.picked_qty,
      remaining: result.data.remaining,
      balanceAfter: result.data.balance_after,
      override: result.data.override,
    },
  };
}

export async function unpickItemAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = unpickSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "unpick_item", {
    p_pick_id: parsed.data.pickId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateOrders();
  return { ok: true, data: null };
}

export async function markPackedAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = packSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "mark_packed", {
    p_order_id: parsed.data.orderId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateOrders(parsed.data.orderId);
  return { ok: true, data: null };
}

export async function markShippedAction(
  input: unknown,
): Promise<ActionResult<{ trackingNo: string | null }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = shipSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    // The shipping form shows the field message; the code stays a generic one.
    return {
      ok: false,
      error: {
        ...actionError("CARRIER_REQUIRED"),
        detail: first?.message,
      },
    };
  }
  const value = parsed.data;
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "mark_shipped", {
    p_order_id: value.orderId,
    p_carrier: value.carrier,
    p_carrier_other: value.carrierOther,
    p_carrier_tracking_no: value.trackingNo,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ carrier_tracking_no: z.string().nullable() })
    .safeParse(data);
  revalidateOrders(value.orderId);
  return {
    ok: true,
    data: {
      trackingNo: result.success ? result.data.carrier_tracking_no : null,
    },
  };
}

export async function cancelOrderAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = cancelSchema.safeParse(input);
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
  const { error } = await rpc(supabase, "cancel_order", {
    p_order_id: parsed.data.orderId,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateOrders(parsed.data.orderId);
  return { ok: true, data: null };
}

// ---- returns ---------------------------------------------------------------------------------

export async function receiveReturnAction(
  input: unknown,
): Promise<ActionResult<{ id: string; returnNo: string; units: number }>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = receiveReturnSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const value = parsed.data;

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "receive_return", {
    p_customer_id: value.customerId,
    p_warehouse_id: value.warehouseId,
    p_order_id: value.orderId,
    p_reason: value.reason,
    p_carrier_tracking_no: value.carrierTrackingNo,
    p_note: value.note,
    p_items: value.items.map((item) => ({
      product_id: item.productId,
      condition: item.condition,
      ...(item.qty ? { qty: item.qty } : {}),
      ...(item.uom ? { uom: item.uom } : {}),
      ...(item.lotId ? { lot_id: item.lotId } : {}),
      ...(item.locationId ? { location_id: item.locationId } : {}),
      ...(item.serials && item.serials.length > 0
        ? { serials: item.serials }
        : {}),
    })),
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z
    .object({ id: z.uuid(), return_no: z.string(), units: z.number() })
    .safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidatePath("/returns");
  revalidatePath("/stock");
  revalidatePath("/orders");
  revalidatePath(`/orders/${value.orderId ?? ""}`);
  return {
    ok: true,
    data: {
      id: result.data.id,
      returnNo: result.data.return_no,
      units: result.data.units,
    },
  };
}

// ---- lookups (read only, RLS applies) ---------------------------------------------------------

const BRIEF_SELECT =
  "id, order_no, qr_code, status, recipient_name, sla_due_at, carrier, carrier_tracking_no, customers(code), order_items(qty, picked_qty, products(sku, name))";

type BriefRow = {
  id: string;
  order_no: string;
  qr_code: string;
  status: OrderBrief["status"];
  recipient_name: string;
  sla_due_at: string;
  carrier: string | null;
  carrier_tracking_no: string | null;
  customers: { code: string } | null;
  order_items: {
    qty: number;
    picked_qty: number;
    products: { sku: string; name: string } | null;
  }[];
};

function toBrief(row: BriefRow): OrderBrief {
  return {
    id: row.id,
    orderNo: row.order_no,
    qrCode: row.qr_code,
    status: row.status,
    customerCode: row.customers?.code ?? "",
    recipientName: row.recipient_name,
    slaDueAt: row.sla_due_at,
    carrier: row.carrier,
    carrierTrackingNo: row.carrier_tracking_no,
    items: row.order_items.map((item) => ({
      sku: item.products?.sku ?? "",
      name: item.products?.name ?? "",
      qty: item.qty,
      pickedQty: item.picked_qty,
    })),
  };
}

// Finds the order of a scanned or typed code: its QR code (O-...) or the merchant's order number.
// The code is untrusted and is only ever a parameter value.
export async function lookupOrderAction(
  input: unknown,
): Promise<ActionResult<OrderBrief | null>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = lookupOrderSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const cleaned = cleanScan(parsed.data.code);

  const supabase = await createUserDb();
  for (const column of ["qr_code", "order_no"] as const) {
    const candidates =
      column === "qr_code" ? [cleaned] : [parsed.data.code, cleaned];
    for (const candidate of new Set(candidates)) {
      const { data, error } = await supabase
        .from("orders")
        .select(BRIEF_SELECT)
        .eq(column, candidate)
        .order("created_at", { ascending: false })
        .limit(2);
      if (error) {
        logger.error("orders.lookup_failed", error);
        return fail(actionError("UNKNOWN"));
      }
      // An order number can exist for two merchants: do not guess.
      if (data.length === 1 && data[0]) {
        return { ok: true, data: toBrief(data[0] as unknown as BriefRow) };
      }
      if (data.length > 1) {
        return fail({
          ...actionError("VALIDATION_FAILED"),
          detail: "พบเลขที่ออเดอร์นี้หลายร้าน กรุณาสแกน QR ในใบแพ็กสินค้า",
        });
      }
    }
  }
  return { ok: true, data: null };
}

// The serial a picker scanned: finds an in-stock serial (S-... or a manufacturer number) of one of
// the products of the order and says where it is.
export async function lookupSerialAction(input: unknown): Promise<
  ActionResult<{
    productId: string;
    serialNo: string;
    locationId: string;
    locationCode: string;
    lotId: string | null;
  } | null>
> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z
    .object({ orderId: uuid, code: z.string().trim().min(1).max(100) })
    .safeParse(input);
  if (!parsed.success) return invalid();

  const supabase = await createUserDb();
  const items = await supabase
    .from("order_items")
    .select("product_id")
    .eq("order_id", parsed.data.orderId);
  if (items.error) return fail(actionError("UNKNOWN"));
  const productIds = items.data.map((item) => item.product_id);
  if (productIds.length === 0) return { ok: true, data: null };

  const cleaned = cleanScan(parsed.data.code);
  const { data, error } = await supabase
    .from("serials")
    .select("product_id, serial_no, location_id, lot_id, locations(code)")
    .in("product_id", productIds)
    .in("serial_no", [...new Set([cleaned, parsed.data.code])])
    .eq("status", "in_stock")
    .limit(2);
  if (error) {
    logger.error("orders.serial_lookup_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  const row = data[0];
  if (!row || !row.location_id || data.length > 1) {
    return { ok: true, data: null };
  }
  return {
    ok: true,
    data: {
      productId: row.product_id,
      serialNo: row.serial_no,
      locationId: row.location_id,
      locationCode: row.locations?.code ?? "",
      lotId: row.lot_id,
    },
  };
}

export async function availableAction(
  input: unknown,
): Promise<ActionResult<AvailableRow[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z
    .object({ warehouseId: uuid, productIds: z.array(uuid).max(200) })
    .safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "available_for_products", {
    p_warehouse_id: parsed.data.warehouseId,
    p_product_ids: parsed.data.productIds,
  });
  if (error) return fail(toActionError(error));
  return {
    ok: true,
    data: (data ?? []).map((row) => ({
      productId: row.product_id,
      onHand: row.on_hand,
      reserved: row.reserved,
      available: row.available,
    })),
  };
}

// Products of one customer by SKU, name, barcode or QR code (typed search in the order form).
export async function searchProductsAction(
  input: unknown,
): Promise<ActionResult<ProductHit[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z
    .object({ customerId: uuid, q: z.string().trim().min(1).max(100) })
    .safeParse(input);
  if (!parsed.success) return invalid();
  const filter = searchFilter(parsed.data.q);
  if (!filter) return { ok: true, data: [] };

  const supabase = await createUserDb();
  const { data, error } = await supabase
    .from("products")
    .select(
      "id, sku, name, unit, product_uoms(uom, label, qty_per_unit, is_active)",
    )
    .eq("customer_id", parsed.data.customerId)
    .eq("is_active", true)
    .or(filter)
    .order("sku")
    .limit(10);
  if (error) {
    logger.error("orders.product_search_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  // The selling price has no select grant; staff read it by function.
  const prices = await loadProductPrices(
    supabase,
    data.map((row) => row.id),
  );
  return {
    ok: true,
    data: data.map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      unit: row.unit,
      sellingPrice: priceOf(prices, row.id).sellingPrice,
      uoms: row.product_uoms
        .filter((uom) => uom.is_active)
        .map((uom) => ({
          uom: uom.uom,
          label: uom.label,
          qtyPerUnit: uom.qty_per_unit,
        })),
    })),
  };
}

// ---- the return form ---------------------------------------------------------------------------

// A shipped order with what can still be returned per line and the lots it was picked from.
export async function loadReturnableAction(
  input: unknown,
): Promise<ActionResult<ReturnableOrder | null>> {
  const found = await lookupOrderAction(input);
  if (!found.ok) return fail(found.error);
  if (!found.data) return { ok: true, data: null };
  const supabase = await createUserDb();
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, order_no, status, customer_id, warehouse_id, customers(code), order_items(id, product_id, picked_qty, returned_qty, products(sku, name, unit, track_serial, track_lots), order_picks(reversed, lots(id, lot_no)))",
    )
    .eq("id", found.data.id)
    .maybeSingle();
  if (error || !data) {
    if (error) logger.error("orders.returnable_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return {
    ok: true,
    data: {
      id: data.id,
      orderNo: data.order_no,
      customerId: data.customer_id,
      customerCode: data.customers?.code ?? "",
      warehouseId: data.warehouse_id,
      status: data.status,
      lines: data.order_items.map((item) => {
        const lots = new Map<string, string>();
        for (const pick of item.order_picks) {
          if (!pick.reversed && pick.lots)
            lots.set(pick.lots.id, pick.lots.lot_no);
        }
        return {
          productId: item.product_id,
          sku: item.products?.sku ?? "",
          name: item.products?.name ?? "",
          unit: item.products?.unit ?? "EA",
          trackSerial: item.products?.track_serial ?? false,
          trackLots: item.products?.track_lots ?? false,
          shipped: item.picked_qty,
          returned: item.returned_qty,
          lots: [...lots].map(([id, lotNo]) => ({ id, lotNo })),
        };
      }),
    },
  };
}

// The locations good returns can go to (storage and receiving).
export async function returnLocationsAction(
  input: unknown,
): Promise<ActionResult<LocationOption[]>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = z.object({ warehouseId: uuid }).safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await supabase
    .from("locations")
    .select("id, code, kind")
    .eq("warehouse_id", parsed.data.warehouseId)
    .eq("is_active", true)
    .in("kind", ["storage", "receiving"])
    .order("code")
    .limit(500);
  if (error) {
    logger.error("orders.return_locations_failed", error);
    return fail(actionError("UNKNOWN"));
  }
  return { ok: true, data };
}
