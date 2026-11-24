import "server-only";

import { parseItems } from "@/features/shipments/items";
import { isShipmentStatus } from "@/features/shipments/status";
import type {
  ShipmentDetail,
  ShipmentFilter,
  ShipmentRow,
} from "@/features/shipments/types";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { logger } from "@/lib/logger";

export const SHIPMENT_PAGE_SIZE = 50;
export const SHIPMENT_REPORT_PAGE = 199;

type ListRow = {
  sort_key: string;
  issue_id: string;
  issue_no: string;
  created_at: string;
  customer_id: string;
  customer_code: string;
  customer_name: string;
  recipient_name: string;
  recipient_phone: string | null;
  recipient_address: string;
  recipient_postcode: string | null;
  carrier: string | null;
  carrier_tracking_no: string | null;
  delivery_status: string;
  delivered_at: string | null;
  status_note: string | null;
  status_changed_at: string | null;
  items: unknown;
};

export function toShipmentRow(row: ListRow): ShipmentRow {
  return {
    sortKey: row.sort_key,
    issueId: row.issue_id,
    issueNo: row.issue_no,
    createdAt: row.created_at,
    customerId: row.customer_id,
    customerCode: row.customer_code,
    customerName: row.customer_name,
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    recipientAddress: row.recipient_address,
    recipientPostcode: row.recipient_postcode,
    carrier: row.carrier,
    carrierTrackingNo: row.carrier_tracking_no,
    status: isShipmentStatus(row.delivery_status)
      ? row.delivery_status
      : "pending",
    deliveredAt: row.delivered_at,
    statusNote: row.status_note,
    statusChangedAt: row.status_changed_at,
    items: parseItems(row.items),
  };
}

// The activity of each shipment: shipments_list does not return it, the table has it.
async function loadActivityRefs(
  supabase: Awaited<ReturnType<typeof createGuardedClient>>,
  ids: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (ids.length === 0) return found;
  const { data, error } = await supabase
    .from("outbound_issues")
    .select("id, activity_ref")
    .in("id", ids)
    .not("activity_ref", "is", null);
  if (error) {
    logger.error("shipments.activity_failed", error);
    return found;
  }
  for (const row of data ?? []) {
    if (row.activity_ref) found.set(row.id, row.activity_ref);
  }
  return found;
}

// One page of the shipment list (shipments_list: staff only, newest first, keyset pagination). It
// asks for one row more than the page, to know whether another page exists.
export async function loadShipmentList(
  filter: ShipmentFilter,
  pageSize: number = SHIPMENT_PAGE_SIZE,
): Promise<{ rows: ShipmentRow[]; nextCursor: string | null } | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await rpc(supabase, "shipments_list", {
    p_customer_id: filter.customerId,
    p_status: filter.status,
    p_carrier: filter.carrier,
    p_search: filter.q,
    p_from: filter.from ?? null,
    p_to: filter.to ?? null,
    p_cursor: filter.cursor,
    p_limit: pageSize + 1,
  });
  if (error) {
    logger.error("shipments.list_failed", error);
    return null;
  }
  const rows = (data ?? []).map(toShipmentRow);
  const page = rows.slice(0, pageSize);
  const activities = await loadActivityRefs(
    supabase,
    page.map((row) => row.issueId),
  );
  for (const row of page) row.activityRef = activities.get(row.issueId) ?? null;
  return {
    rows: page,
    nextCursor: rows.length > pageSize ? (page.at(-1)?.sortKey ?? null) : null,
  };
}

// One shipment with the goods that left for it. An issue without a recipient is not a shipment:
// it answers null (the page shows "not found"). The lines are the negative stock movements of the
// issue (what really left, lot by lot), summed per product; no cost or price is read.
export async function loadShipment(id: string): Promise<ShipmentDetail | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [issue, movements] = await Promise.all([
    supabase
      .from("outbound_issues")
      .select(
        "id, issue_no, created_at, customer_id, recipient_name, recipient_phone, recipient_address, recipient_postcode, carrier, carrier_tracking_no, delivery_status, delivered_at, status_note, status_changed_at, note, customers(code, name), warehouses(code)",
      )
      .eq("id", id)
      .not("recipient_name", "is", null)
      .maybeSingle(),
    supabase
      .from("stock_movements")
      .select("qty_change, products(id, sku, name, unit)")
      .eq("reference_id", id)
      .eq("reference_type", "outbound_issue")
      .lt("qty_change", 0)
      .limit(1000),
  ]);
  if (issue.error) logger.error("shipments.detail_failed", issue.error);
  if (movements.error) logger.error("shipments.lines_failed", movements.error);
  const row = issue.data;
  if (!row || row.recipient_name === null || row.recipient_address === null) {
    return null;
  }

  const byProduct = new Map<string, ShipmentDetail["lines"][number]>();
  for (const movement of movements.data ?? []) {
    const product = movement.products;
    if (!product) continue;
    const line = byProduct.get(product.id);
    if (line) line.qtyEa += Math.abs(movement.qty_change);
    else {
      byProduct.set(product.id, {
        productId: product.id,
        sku: product.sku,
        name: product.name,
        unit: product.unit,
        qtyEa: Math.abs(movement.qty_change),
      });
    }
  }
  const lines = [...byProduct.values()].sort((a, b) =>
    a.sku.localeCompare(b.sku),
  );
  return {
    sortKey: row.created_at,
    issueId: row.id,
    issueNo: row.issue_no,
    createdAt: row.created_at,
    customerId: row.customer_id,
    customerCode: row.customers?.code ?? "",
    customerName: row.customers?.name ?? "",
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    recipientAddress: row.recipient_address,
    recipientPostcode: row.recipient_postcode,
    carrier: row.carrier,
    carrierTrackingNo: row.carrier_tracking_no,
    status: isShipmentStatus(row.delivery_status)
      ? row.delivery_status
      : "pending",
    deliveredAt: row.delivered_at,
    statusNote: row.status_note,
    statusChangedAt: row.status_changed_at,
    items: lines.map((line) => ({
      sku: line.sku,
      name: line.name,
      qtyEa: line.qtyEa,
    })),
    warehouseCode: row.warehouses?.code ?? "",
    note: row.note,
    lines,
  };
}
