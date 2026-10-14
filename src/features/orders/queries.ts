import "server-only";

import type {
  OrderDetail,
  OrderItemRow,
  OrderListRow,
  OrderPickRow,
  OrderReturnRow,
  PickSuggestion,
} from "@/features/orders/types";
import { loadOrderItemPrices } from "@/features/products/prices";
import { searchPattern } from "@/features/products/search";
import { createGuardedClient } from "@/lib/auth";
import {
  decodeCursor,
  descCursorFilter,
  encodeCursor,
  quoteFilterValue,
} from "@/lib/cursor";
import { logger } from "@/lib/logger";
import type { OrderStatusValue } from "@/lib/order-sla";

// Read helpers of the order pages. Each creates its client through createGuardedClient, so a
// signed-out visitor never triggers anonymous queries. Row-level security decides what is visible.

export const ORDER_PAGE_SIZE = 25;

const ORDER_STATUSES: readonly OrderStatusValue[] = [
  "pending",
  "picking",
  "packed",
  "shipped",
  "cancelled",
];

export function isOrderStatus(value: string): value is OrderStatusValue {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

export type OrderListFilter = {
  status: OrderStatusValue | "";
  customerId: string;
  warehouseId: string;
  from: string;
  to: string;
  overdueOnly: boolean;
  q: string;
  after: string;
};

export type OrderListPage = {
  rows: OrderListRow[];
  nextCursor: string | null;
  failed: boolean;
};

export async function loadOrderList(
  filter: OrderListFilter,
): Promise<OrderListPage> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const cursor = decodeCursor(filter.after);

  let query = supabase
    .from("orders")
    .select(
      "id, order_no, status, recipient_name, sla_due_at, created_at, carrier, carrier_other, carrier_tracking_no, returned_qty, customers(code), warehouses(code), order_items(qty, picked_qty)",
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(ORDER_PAGE_SIZE + 1);
  if (filter.status) query = query.eq("status", filter.status);
  if (filter.customerId) query = query.eq("customer_id", filter.customerId);
  if (filter.warehouseId) query = query.eq("warehouse_id", filter.warehouseId);
  if (filter.from) {
    query = query.gte("created_at", `${filter.from}T00:00:00+07:00`);
  }
  if (filter.to) {
    // up to and including the whole "to" day in Bangkok
    const end = new Date(`${filter.to}T00:00:00+07:00`);
    end.setUTCDate(end.getUTCDate() + 1);
    query = query.lt("created_at", end.toISOString());
  }
  if (filter.overdueOnly) {
    query = query
      .in("status", ["pending", "picking", "packed"])
      .lt("sla_due_at", new Date().toISOString());
  }
  const pattern = searchPattern(filter.q);
  if (pattern) {
    const upper = searchPattern(filter.q.toUpperCase()) as string;
    query = query.or(
      [
        `order_no.ilike.${quoteFilterValue(pattern)}`,
        `carrier_tracking_no.ilike.${quoteFilterValue(upper)}`,
        `recipient_name.ilike.${quoteFilterValue(pattern)}`,
        `qr_code.ilike.${quoteFilterValue(upper)}`,
      ].join(","),
    );
  }
  if (cursor) query = query.or(descCursorFilter("created_at", cursor));

  const { data, error } = await query;
  if (error) {
    logger.error("orders.list_failed", error);
    return { rows: [], nextCursor: null, failed: true };
  }
  const hasMore = data.length > ORDER_PAGE_SIZE;
  const rows = data.slice(0, ORDER_PAGE_SIZE).map((row): OrderListRow => ({
    id: row.id,
    orderNo: row.order_no,
    customerCode: row.customers?.code ?? "",
    warehouseCode: row.warehouses?.code ?? "",
    recipientName: row.recipient_name,
    status: row.status,
    slaDueAt: row.sla_due_at,
    createdAt: row.created_at,
    carrier: row.carrier,
    carrierOther: row.carrier_other,
    carrierTrackingNo: row.carrier_tracking_no,
    returnedQty: row.returned_qty,
    units: row.order_items.reduce((sum, item) => sum + item.qty, 0),
    pickedUnits: row.order_items.reduce(
      (sum, item) => sum + item.picked_qty,
      0,
    ),
  }));
  const last = rows.at(-1);
  return {
    rows,
    nextCursor:
      hasMore && last ? encodeCursor({ t: last.createdAt, id: last.id }) : null,
    failed: false,
  };
}

export type LoadedOrder = {
  order: OrderDetail;
  items: OrderItemRow[];
  picks: OrderPickRow[];
  returns: OrderReturnRow[];
};

export async function loadOrder(id: string): Promise<LoadedOrder | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [orderResult, itemResult, returnResult] = await Promise.all([
    supabase
      .from("orders")
      .select(
        "id, order_no, qr_code, tracking_code, status, customer_id, warehouse_id, recipient_name, recipient_phone, recipient_address, recipient_postcode, carrier, carrier_other, carrier_tracking_no, note, sla_due_at, created_at, picking_started_at, packed_at, shipped_at, cancelled_at, cancel_reason, returned_qty, customers(code, name), warehouses(code)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("order_items")
      .select(
        "id, product_id, qty, picked_qty, returned_qty, products(sku, name, unit, track_serial, track_lots)",
      )
      .eq("order_id", id)
      .order("id"),
    supabase
      .from("returns")
      .select("id, return_no, reason, received_at, return_items(qty)")
      .eq("order_id", id)
      .order("received_at", { ascending: false }),
  ]);
  if (orderResult.error)
    logger.error("orders.detail_failed", orderResult.error);
  if (itemResult.error) logger.error("orders.items_failed", itemResult.error);
  const row = orderResult.data;
  if (!row) return null;

  // The line price has no select grant; staff read it by function.
  const itemPrices = await loadOrderItemPrices(supabase, id);
  const items = (itemResult.data ?? []).map((item): OrderItemRow => ({
    id: item.id,
    productId: item.product_id,
    sku: item.products?.sku ?? "",
    productName: item.products?.name ?? "",
    unit: item.products?.unit ?? "EA",
    trackSerial: item.products?.track_serial ?? false,
    trackLots: item.products?.track_lots ?? false,
    qty: item.qty,
    pickedQty: item.picked_qty,
    returnedQty: item.returned_qty,
    unitPrice: itemPrices.get(item.id) ?? null,
  }));

  const itemIds = items.map((item) => item.id);
  const picks: OrderPickRow[] = [];
  if (itemIds.length > 0) {
    const pickResult = await supabase
      .from("order_picks")
      .select(
        "id, order_item_id, qty, picked_at, override_reason, reversed, locations(code), lots(lot_no, expiry_date), order_pick_serials(serials(serial_no))",
      )
      .in("order_item_id", itemIds)
      .order("picked_at", { ascending: false })
      .limit(500);
    if (pickResult.error) logger.error("orders.picks_failed", pickResult.error);
    const skuOf = new Map(items.map((item) => [item.id, item.sku]));
    for (const pick of pickResult.data ?? []) {
      picks.push({
        id: pick.id,
        orderItemId: pick.order_item_id,
        sku: skuOf.get(pick.order_item_id) ?? "",
        locationCode: pick.locations?.code ?? "",
        lotNo: pick.lots?.lot_no ?? null,
        expiryDate: pick.lots?.expiry_date ?? null,
        qty: pick.qty,
        pickedAt: pick.picked_at,
        overrideReason: pick.override_reason,
        reversed: pick.reversed,
        serials: pick.order_pick_serials.flatMap((link) =>
          link.serials ? [link.serials.serial_no] : [],
        ),
      });
    }
  }

  return {
    order: {
      id: row.id,
      orderNo: row.order_no,
      qrCode: row.qr_code,
      trackingCode: row.tracking_code,
      status: row.status,
      customerId: row.customer_id,
      customerCode: row.customers?.code ?? "",
      customerName: row.customers?.name ?? "",
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouses?.code ?? "",
      recipientName: row.recipient_name,
      recipientPhone: row.recipient_phone,
      recipientAddress: row.recipient_address,
      recipientPostcode: row.recipient_postcode,
      carrier: row.carrier,
      carrierOther: row.carrier_other,
      carrierTrackingNo: row.carrier_tracking_no,
      note: row.note,
      slaDueAt: row.sla_due_at,
      createdAt: row.created_at,
      pickingStartedAt: row.picking_started_at,
      packedAt: row.packed_at,
      shippedAt: row.shipped_at,
      cancelledAt: row.cancelled_at,
      cancelReason: row.cancel_reason,
      returnedQty: row.returned_qty,
    },
    items,
    picks,
    returns: (returnResult.data ?? []).map((ret) => ({
      id: ret.id,
      returnNo: ret.return_no,
      reason: ret.reason,
      receivedAt: ret.received_at,
      units: ret.return_items.reduce((sum, item) => sum + item.qty, 0),
    })),
  };
}

export async function loadPickSuggestions(
  orderId: string,
): Promise<PickSuggestion[]> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("order_pick_suggestions", {
    p_order_id: orderId,
  });
  if (error) {
    logger.error("orders.suggestions_failed", error);
    return [];
  }
  return (data ?? []).map((row) => ({
    orderItemId: row.order_item_id,
    productId: row.product_id,
    locationId: row.location_id,
    locationCode: row.location_code,
    lotId: row.lot_id,
    lotNo: row.lot_no,
    expiryDate: row.expiry_date,
    onHand: row.on_hand,
    rank: row.rank,
  }));
}
