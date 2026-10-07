import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
} from "@/features/portal/types";
import type { Database } from "@/types/database";

// Loads the portal with the caller's own client. Every function it calls is security definer,
// takes no customer id and refuses anyone who is not an active customer user, so what comes back
// is only the caller's own customer. Returns null if anything fails.
export async function loadPortalData(
  supabase: SupabaseClient<Database>,
  params: PortalParams,
): Promise<PortalData | null> {
  const kpis = await supabase.rpc("portal_kpis");
  const kpi = kpis.data?.[0];
  if (kpis.error || !kpi) return null;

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
    },
    stock: [],
    documents: [],
    movements: [],
    truncated: false,
  };

  if (params.tab === "stock") {
    const result = await supabase.rpc("portal_stock", {
      p_search: params.q || undefined,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return null;
    data.stock = result.data.map((row) => ({
      materialCode: row.material_code,
      description: row.material_description,
      lotNo: row.lot_no,
      bbd: row.bbd,
      daysLeft: row.days_left,
      qtyEa: Number(row.qty_ea),
      qtyDamagedEa: Number(row.qty_damaged_ea),
      packDisplay: row.pack_display,
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  } else if (params.tab === "documents") {
    const result = await supabase.rpc("portal_documents", {
      p_from: params.from,
      p_to: params.to,
      p_kind: params.kind,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return null;
    data.documents = result.data.map((row) => ({
      docNo: row.doc_no,
      docType: row.doc_type === "issue" ? "issue" : "receive",
      referenceNo: row.reference_no,
      activity: row.activity,
      docDate: row.doc_date,
      deliveredDate: row.delivered_date,
      status: row.status === "closed" ? "closed" : "open",
      totalEa: Number(row.total_ea),
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  } else {
    const result = await supabase
      .rpc("portal_client_movements", {
        p_from: params.from,
        p_to: params.to,
        p_activity_ref: params.activity || undefined,
      })
      .range(0, PORTAL_SHOWN_ROWS - 1);
    if (result.error) return null;
    data.movements = result.data.map((row) => ({
      docType: row.doc_type,
      materialCode: row.material_code,
      description: row.material_description,
      bbd: row.bbd,
      qtyEa: row.qty_ea,
      activity: row.activity,
      receivedDate: row.received_date,
      invoiceNo: row.invoice_no,
      deliveredDate: row.delivered_date,
      deliveryDocNo: row.delivery_doc_no,
      docNo: row.doc_no,
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  }
  return data;
}
