import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { DashboardData, PendingProblem } from "@/features/dashboard/types";
import { bangkokDateString } from "@/lib/report-dates";
import type { Database } from "@/types/database";

const PROBLEMS: readonly PendingProblem[] = [
  "discrepancy",
  "missing_delivery_info",
  "missing_delivery_doc",
  "missing_delivery_date",
];

function problemOf(value: string): PendingProblem {
  return (PROBLEMS as readonly string[]).includes(value)
    ? (value as PendingProblem)
    : "discrepancy";
}

// Loads everything the dashboard shows with the caller's own client (row-level security applies,
// and every function refuses non-staff). Returns null when any part fails, so the screen keeps
// the numbers it already has instead of showing a half-updated mix.
export async function loadDashboardData(
  supabase: SupabaseClient<Database>,
  warehouseId: string | null,
): Promise<DashboardData | null> {
  const warehouse = warehouseId ?? undefined;
  const [
    kpis,
    daily,
    sales,
    low,
    expiring,
    pending,
    recent,
    orderKpis,
    orderActions,
    billingActions,
  ] = await Promise.all([
    supabase.rpc("dashboard_stock_kpis", { p_warehouse_id: warehouse }),
    supabase.rpc("dashboard_movements_daily", {
      p_days: 30,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("dashboard_sales_daily", {
      p_days: 30,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("low_stock_products", { p_limit: 50 }),
    supabase.rpc("expiring_lots", {
      p_days: 30,
      p_limit: 50,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("dashboard_pending_documents", {
      p_limit: 20,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("dashboard_recent_documents", {
      p_limit: 8,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("dashboard_order_kpis", { p_warehouse_id: warehouse }),
    supabase.rpc("dashboard_order_actions", {
      p_limit: 50,
      p_warehouse_id: warehouse,
    }),
    supabase.rpc("dashboard_billing_actions"),
  ]);
  const kpi = kpis.data?.[0];
  const orderKpi = orderKpis.data?.[0];
  if (
    orderKpis.error ||
    !orderKpi ||
    orderActions.error ||
    billingActions.error ||
    kpis.error ||
    !kpi ||
    daily.error ||
    sales.error ||
    low.error ||
    expiring.error ||
    pending.error ||
    recent.error
  ) {
    return null;
  }

  return {
    warehouseId,
    today: bangkokDateString(),
    kpis: {
      activeSkusWithStock: Number(kpi.active_skus_with_stock),
      totalUnitsEa: Number(kpi.total_units_ea),
      lowStockCount: Number(kpi.low_stock_count),
      nearExpiryLots: Number(kpi.near_expiry_lots),
      expiredLotsOnHand: Number(kpi.expired_lots_on_hand),
      receiptsToday: Number(kpi.receipts_today),
      unitsReceivedToday: Number(kpi.units_received_today),
      unitsIssuedToday: Number(kpi.units_issued_today),
      openReceiptsWithDiscrepancy: Number(kpi.open_receipts_with_discrepancy),
      openIssuesMissingDeliveryInfo: Number(
        kpi.open_issues_missing_delivery_info,
      ),
      stockValueThb: Number(kpi.stock_value_thb),
      lotsWithoutCost: Number(kpi.lots_without_cost),
      salesMonthThb: Number(kpi.sales_month_thb),
      grossProfitMonthThb: Number(kpi.gross_profit_month_thb),
    },
    orders: {
      createdToday: Number(orderKpi.created_today),
      pending: Number(orderKpi.pending),
      picking: Number(orderKpi.picking),
      packed: Number(orderKpi.packed),
      shippedToday: Number(orderKpi.shipped_today),
      overdue: Number(orderKpi.overdue),
    },
    orderActions: orderActions.data.map((row) => ({
      orderId: row.order_id,
      orderNo: row.order_no,
      customerCode: row.customer_code,
      status: row.status,
      kind:
        row.kind === "overdue" || row.kind === "to_ship" ? row.kind : "to_pick",
      slaDueAt: row.sla_due_at,
    })),
    billingActions: billingActions.data.map((row) => ({
      kind: row.kind === "invoice_draft" ? "invoice_draft" : "count_approval",
      refId: row.ref_id,
      label: row.label,
      scopeCode: row.customer_code,
      at: row.at,
    })),
    daily: daily.data.map((row) => ({
      day: row.day,
      qtyIn: Number(row.qty_in),
      qtyOut: Number(row.qty_out),
      revenueThb: Number(
        sales.data.find((point) => point.day === row.day)?.revenue_thb ?? 0,
      ),
    })),
    lowStock: low.data.map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      name: row.product_name,
      unit: row.unit,
      customerCode: row.customer_code,
      available: Number(row.available),
      reorderPoint: row.reorder_point,
    })),
    expiring: expiring.data.map((row) => ({
      productId: row.product_id,
      sku: row.sku,
      name: row.product_name,
      customerCode: row.customer_code,
      lotNo: row.lot_no,
      expiryDate: row.expiry_date,
      daysLeft: row.days_left,
      onHand: Number(row.on_hand),
      locationCount: Number(row.location_count),
    })),
    pending: pending.data.map((row) => ({
      kind: row.doc_kind === "issue" ? "issue" : "receipt",
      id: row.doc_id,
      docNo: row.doc_no,
      customerCode: row.customer_code,
      referenceNo: row.reference_no,
      problem: problemOf(row.problem),
      createdAt: row.created_at,
    })),
    recent: recent.data.map((row) => ({
      kind:
        row.doc_kind === "receipt" ||
        row.doc_kind === "issue" ||
        row.doc_kind === "order" ||
        row.doc_kind === "return" ||
        row.doc_kind === "transfer"
          ? row.doc_kind
          : "adjustment",
      id: row.doc_id,
      docNo: row.doc_no,
      customerCode: row.customer_code,
      lineCount: Number(row.line_count),
      qtyEa: Number(row.qty_ea),
      createdAt: row.created_at,
    })),
  };
}
