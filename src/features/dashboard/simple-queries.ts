import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  computeStockStatus,
  countLowWithStock,
  LOW_STOCK_LIMIT,
  mapMovementDays,
  MOVEMENT_DAYS,
} from "@/features/dashboard/simple-chart-data";
import type { SimpleDashboardData } from "@/features/dashboard/simple-types";
import type { RecentDocument } from "@/features/dashboard/types";
import { bangkokDateString } from "@/lib/report-dates";
import type { Database } from "@/types/database";

const RECENT_KINDS: readonly RecentDocument["kind"][] = [
  "receipt",
  "issue",
  "order",
  "return",
  "transfer",
  "adjustment",
];

// The start of the Bangkok day as an instant (UTC), for filtering timestamps.
export function bangkokDayStartIso(today: string): string {
  return new Date(`${today}T00:00:00+07:00`).toISOString();
}

// Loads the simple dashboard with the caller's own client (row-level security applies; the stock
// function refuses anyone who is not staff). Returns null when any part fails, so the screen keeps
// the numbers it already has instead of a half-updated mix.
export async function loadSimpleDashboard(
  supabase: SupabaseClient<Database>,
): Promise<SimpleDashboardData | null> {
  const today = bangkokDateString();
  const since = bangkokDayStartIso(today);
  // A shipment is an issue with a recipient; older issues have none and are not counted.
  const shipments = () =>
    supabase
      .from("outbound_issues")
      .select("id", { count: "exact", head: true })
      .not("recipient_name", "is", null);
  const [
    kpis,
    recent,
    pending,
    sentToday,
    sentTodayUnset,
    movements,
    lowStock,
    activeProducts,
  ] = await Promise.all([
    supabase.rpc("dashboard_stock_kpis", {}),
    supabase.rpc("dashboard_recent_documents", { p_limit: 8 }),
    shipments().eq("delivery_status", "pending"),
    shipments()
      .in("delivery_status", ["shipped", "delivered"])
      .gte("status_changed_at", since),
    // A shipment that left with its tracking number at creation may have no status change yet.
    shipments()
      .in("delivery_status", ["shipped", "delivered"])
      .is("status_changed_at", null)
      .gte("created_at", since),
    supabase.rpc("dashboard_movements_daily", { p_days: MOVEMENT_DAYS }),
    supabase.rpc("low_stock_products", { p_limit: LOW_STOCK_LIMIT }),
    supabase
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true),
  ]);
  const kpi = kpis.data?.[0];
  if (
    kpis.error ||
    !kpi ||
    recent.error ||
    pending.error ||
    sentToday.error ||
    sentTodayUnset.error ||
    movements.error ||
    lowStock.error ||
    activeProducts.error ||
    activeProducts.count === null
  ) {
    return null;
  }
  return {
    today,
    totalUnitsEa: Number(kpi.total_units_ea),
    skusWithStock: Number(kpi.active_skus_with_stock),
    pendingShipments: pending.count ?? 0,
    shippedToday: (sentToday.count ?? 0) + (sentTodayUnset.count ?? 0),
    movements: mapMovementDays(movements.data),
    stockStatus: computeStockStatus({
      activeProducts: activeProducts.count,
      skusWithStock: Number(kpi.active_skus_with_stock),
      lowStock: countLowWithStock(lowStock.data),
    }),
    recent: recent.data.map((row) => ({
      kind:
        (RECENT_KINDS as readonly string[]).includes(row.doc_kind) &&
        row.doc_kind !== "order"
          ? (row.doc_kind as RecentDocument["kind"])
          : row.doc_kind === "order"
            ? "order"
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
