import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PORTAL_SHOWN_ROWS,
  type PortalData,
  type PortalParams,
} from "@/features/portal/types";
import type { Database } from "@/types/database";

// The portal functions raise FORBIDDEN for a user who is no longer an active customer user (for
// example, the customer was just deactivated). That is "no access", not a failure.
export type PortalLoad =
  { ok: true; data: PortalData } | { ok: false; forbidden: boolean };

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
      stockValueThb: Number(kpi.stock_value_thb),
      lotsWithoutCost: Number(kpi.lots_without_cost),
      salesMonthThb: Number(kpi.sales_month_thb),
      grossProfitMonthThb: Number(kpi.gross_profit_month_thb),
    },
    stock: [],
    documents: [],
    movements: [],
    valueByActivity: [],
    sales: [],
    truncated: false,
  };

  if (params.tab === "stock") {
    const result = await supabase.rpc("portal_stock", {
      p_search: params.q || undefined,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return failure(result.error);
    data.stock = result.data.map((row) => ({
      materialCode: row.material_code,
      description: row.material_description,
      lotNo: row.lot_no,
      bbd: row.bbd,
      daysLeft: row.days_left,
      qtyEa: Number(row.qty_ea),
      qtyDamagedEa: Number(row.qty_damaged_ea),
      packDisplay: row.pack_display,
      unitCost: row.unit_cost,
      valueThb: row.value_thb,
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  } else if (params.tab === "documents") {
    const result = await supabase.rpc("portal_documents", {
      p_from: params.from,
      p_to: params.to,
      p_kind: params.kind,
      p_limit: PORTAL_SHOWN_ROWS,
    });
    if (result.error) return failure(result.error);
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
  } else if (params.tab === "sales") {
    const result = await supabase.rpc("portal_sales_by_product", {
      p_from: params.from,
      p_to: params.to,
    });
    if (result.error) return failure(result.error);
    data.sales = result.data.map((row) => ({
      kind: row.row_kind === "total" ? "total" : "row",
      sku: row.sku,
      name: row.product_name,
      qtyEa: Number(row.qty_ea),
      revenueThb: Number(row.revenue_thb),
      costThb: Number(row.cost_thb),
      grossProfitThb: Number(row.gross_profit_thb),
      marginPct: row.margin_pct === null ? null : Number(row.margin_pct),
      rowsWithoutPrice: Number(row.rows_without_price),
      rowsWithoutCost: Number(row.rows_without_cost),
    }));
  } else if (params.tab === "value") {
    const result = await supabase.rpc("portal_value_by_activity", {
      p_from: params.from,
      p_to: params.to,
    });
    if (result.error) return failure(result.error);
    data.valueByActivity = result.data.map((row) => ({
      kind: row.row_kind === "total" ? "total" : "row",
      activity: row.activity,
      issuedEa: Number(row.issued_ea),
      valueThb: Number(row.value_thb),
      documents: Number(row.documents),
      rowsWithoutCost: Number(row.rows_without_cost),
    }));
  } else {
    const result = await supabase
      .rpc("portal_client_movements", {
        p_from: params.from,
        p_to: params.to,
        p_activity_ref: params.activity || undefined,
      })
      .range(0, PORTAL_SHOWN_ROWS - 1);
    if (result.error) return failure(result.error);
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
      unitCost: row.unit_cost,
      valueThb: row.value_thb,
    }));
    data.truncated = result.data.length >= PORTAL_SHOWN_ROWS;
  }
  return { ok: true, data };
}
