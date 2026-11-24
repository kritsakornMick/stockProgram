import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadProductImageUrlsBySku } from "@/features/products/images";
import type { PortalShipmentRow } from "@/features/shipments/export-columns";
import { parseItems } from "@/features/shipments/items";
import { isShipmentStatus } from "@/features/shipments/status";
import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
  type PortalReceivedRow,
} from "@/features/portal/types";
import type { Database } from "@/types/database";

// The portal functions raise FORBIDDEN for a user who is no longer an active customer user (for
// example, the customer was just deactivated). That is "no access", not a failure.
export type PortalLoad =
  { ok: true; data: PortalData } | { ok: false; forbidden: boolean };

// How many movement rows are read to find the receipts among them.
const PORTAL_FETCH_ROWS = 1000;

type MovementRow =
  Database["public"]["Functions"]["portal_client_movements"]["Returns"][number];
type ShipmentApiRow =
  Database["public"]["Functions"]["portal_shipments"]["Returns"][number];

export function toReceivedRows(
  rows: readonly MovementRow[],
): PortalReceivedRow[] {
  return rows
    .filter((row) => row.doc_type === "receive")
    .map((row) => ({
      materialCode: row.material_code,
      description: row.material_description,
      bbd: row.bbd,
      qtyEa: Number(row.qty_ea),
      receivedDate: row.received_date ?? row.movement_date,
      invoiceNo: row.invoice_no,
      docNo: row.doc_no,
    }));
}

export function toPortalShipment(row: ShipmentApiRow): PortalShipmentRow {
  return {
    sortKey: row.sort_key,
    issueNo: row.issue_no,
    createdAt: row.created_at,
    activityRef: row.activity_ref,
    proofCount: row.proof_count,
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
    items: parseItems(row.items),
  };
}

function failure(error: { message?: string } | null): PortalLoad {
  return { ok: false, forbidden: error?.message === "FORBIDDEN" };
}

// Loads the portal with the caller's own client. Every function it calls is security definer,
// takes no customer id and refuses anyone who is not an active customer user, so what comes back
// is only the caller's own customer. A refusal is reported as `forbidden`; anything else that
// fails is a plain failure.
export async function loadPortalData(
  supabase: SupabaseClient<Database>,
  params: PortalParams,
): Promise<PortalLoad> {
  const kpis = await supabase.rpc("portal_kpis");
  if (kpis.error) return failure(kpis.error);
  const kpi = kpis.data?.[0];
  if (!kpi) return failure(null);

  const data: PortalData = {
    params,
    kpis: {
      totalEaOnHand: Number(kpi.total_ea_on_hand),
      skusWithStock: Number(kpi.skus_with_stock),
      lotsNearBbd: Number(kpi.lots_near_bbd),
      expiredLots: Number(kpi.expired_lots),
      receivedWeekEa: Number(kpi.received_week_ea),
      issuedWeekEa: Number(kpi.issued_week_ea),
      openDocuments: Number(kpi.open_documents),
      ordersInProgress: Number(kpi.orders_in_progress),
      shippedWeek: Number(kpi.shipped_week),
    },
    stock: [],
    received: [],
    shipments: [],
    truncated: false,
  };

  if (params.tab === "stock") {
    const result = await supabase.rpc("portal_stock", {
      p_search: params.q || undefined,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return failure(result.error);
    // The photos of the whole list in one query (the caller's own client: only this customer's
    // products are visible) and one batch of signed links.
    const images = await loadProductImageUrlsBySku(
      supabase,
      result.data.map((row) => row.material_code),
    );
    data.stock = result.data.map((row) => ({
      materialCode: row.material_code,
      description: row.material_description,
      lotNo: row.lot_no,
      bbd: row.bbd,
      daysLeft: row.days_left,
      qtyEa: Number(row.qty_ea),
      qtyDamagedEa: Number(row.qty_damaged_ea),
      packDisplay: row.pack_display,
      imageUrl: images.get(row.material_code) ?? null,
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  } else if (params.tab === "received") {
    // Receipt lines: the client movement function holds receipts and issues; keep the receipts.
    const result = await supabase
      .rpc("portal_client_movements", { p_from: params.from, p_to: params.to })
      .range(0, PORTAL_FETCH_ROWS - 1);
    if (result.error) return failure(result.error);
    data.received = toReceivedRows(result.data);
    data.truncated =
      result.data.length >= PORTAL_FETCH_ROWS ||
      data.received.length > PORTAL_SHOWN_ROWS;
    data.received = data.received.slice(0, PORTAL_SHOWN_ROWS);
  } else {
    const result = await supabase.rpc("portal_shipments", {
      p_from: params.from,
      p_to: params.to,
      p_search: params.q || undefined,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return failure(result.error);
    data.shipments = result.data.map(toPortalShipment);
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  }
  return { ok: true, data };
}
