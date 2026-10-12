import "server-only";

import { isCountStatus, parseScope } from "@/features/counts/labels";
import type {
  CountHeader,
  CountListRow,
  CountProgress,
  CountReviewLine,
  CountStatus,
  CountVariance,
} from "@/features/counts/types";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";
import type { SupabaseClient } from "@supabase/supabase-js";

// Read helpers of the count pages. Each creates its client through createGuardedClient, so a
// signed-out visitor never triggers anonymous queries. Row-level security decides what is visible,
// and the database functions refuse the roles that may not call them.

export const COUNT_PAGE_SIZE = 50;

type Client = SupabaseClient<Database>;

// The names of the users who created / submitted / approved counts (staff and admins can read
// every profile).
async function namesOf(
  supabase: Client,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (unique.length === 0) return new Map();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name")
    .in("id", unique);
  if (error) {
    logger.error("counts.names_failed", error);
    return new Map();
  }
  return new Map(data.map((row) => [row.id, row.full_name]));
}

export type CountListFilter = { status: CountStatus | ""; warehouseId: string };

export async function loadCountList(
  filter: CountListFilter,
): Promise<{ rows: CountListRow[]; failed: boolean }> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  let query = supabase
    .from("stock_counts")
    .select(
      "id, count_no, status, blind, scope, created_at, created_by, approved_at, warehouses(code)",
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(COUNT_PAGE_SIZE);
  if (filter.status && isCountStatus(filter.status)) {
    query = query.eq("status", filter.status);
  }
  if (filter.warehouseId) query = query.eq("warehouse_id", filter.warehouseId);
  const { data, error } = await query;
  if (error) {
    logger.error("counts.list_failed", error);
    return { rows: [], failed: true };
  }
  const names = await namesOf(
    supabase,
    data.map((row) => row.created_by),
  );
  return {
    failed: false,
    rows: data.map((row): CountListRow => ({
      id: row.id,
      countNo: row.count_no,
      warehouseCode: row.warehouses?.code ?? "",
      status: isCountStatus(row.status) ? row.status : "open",
      blind: row.blind,
      scope: parseScope(row.scope),
      createdAt: row.created_at,
      createdByName: names.get(row.created_by) ?? "",
      approvedAt: row.approved_at,
    })),
  };
}

export async function loadCountHeader(
  countId: string,
): Promise<CountHeader | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("stock_counts")
    .select(
      "id, count_no, warehouse_id, status, blind, scope, note, created_at, created_by, submitted_at, submitted_by, approved_at, approved_by, cancelled_at, cancel_reason, warehouses(code)",
    )
    .eq("id", countId)
    .maybeSingle();
  if (error) {
    logger.error("counts.header_failed", error);
    return null;
  }
  if (!data) return null;
  const names = await namesOf(supabase, [
    data.created_by,
    data.submitted_by,
    data.approved_by,
  ]);
  return {
    id: data.id,
    countNo: data.count_no,
    warehouseId: data.warehouse_id,
    warehouseCode: data.warehouses?.code ?? "",
    status: isCountStatus(data.status) ? data.status : "open",
    blind: data.blind,
    scope: parseScope(data.scope),
    note: data.note,
    createdAt: data.created_at,
    createdByName: names.get(data.created_by) ?? "",
    submittedAt: data.submitted_at,
    submittedByName: data.submitted_by
      ? (names.get(data.submitted_by) ?? "")
      : null,
    approvedAt: data.approved_at,
    approvedByName: data.approved_by
      ? (names.get(data.approved_by) ?? "")
      : null,
    cancelledAt: data.cancelled_at,
    cancelReason: data.cancel_reason,
  };
}

export async function loadCountProgress(
  countId: string,
): Promise<CountProgress | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await rpc(supabase, "count_progress", {
    p_count_id: countId,
  });
  const row = data?.[0];
  if (error || !row) {
    if (error) logger.error("counts.progress_failed", error);
    return null;
  }
  return {
    locationsTotal: Number(row.locations_total),
    locationsDone: Number(row.locations_done),
    linesCounted: Number(row.lines_counted),
    linesUncounted: Number(row.lines_uncounted),
  };
}

export async function loadCountReview(
  countId: string,
): Promise<CountReviewLine[] | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await rpc(supabase, "count_lines_review", {
    p_count_id: countId,
  });
  if (error || !data) {
    if (error) logger.error("counts.review_failed", error);
    return null;
  }
  return data.map((row): CountReviewLine => ({
    lineId: row.line_id,
    productId: row.product_id,
    sku: row.sku,
    productName: row.product_name,
    unit: row.unit,
    customerCode: row.customer_code,
    locationId: row.location_id,
    locationCode: row.location_code,
    lotId: row.lot_id,
    lotNo: row.lot_no,
    expiryDate: row.expiry_date,
    countedQty: row.counted_qty,
    systemQty: row.system_qty_at_count,
    delta: row.delta,
    currentOnHand: row.current_on_hand,
    afterApproval: row.after_approval,
    versions: row.versions,
    zeroConfirmed: row.zero_confirmed,
    appliedDelta: row.applied_delta,
    countedAt: row.counted_at,
  }));
}

// The variance summary of a count (admin only: the database refuses anyone else).
export async function loadCountVariance(
  countId: string,
): Promise<CountVariance | null> {
  const supabase = await createGuardedClient(["admin"]);
  const { data, error } = await rpc(supabase, "report_count_variance", {
    p_count_id: countId,
  });
  if (error || !data) {
    if (error) logger.error("counts.variance_failed", error);
    return null;
  }
  const summary = data.find((row) => row.row_kind === "summary");
  if (!summary) return null;
  return {
    lines: Number(summary.lines ?? 0),
    zeroVarianceLines: Number(summary.zero_variance_lines ?? 0),
    accuracyPct:
      summary.accuracy_pct === null ? null : Number(summary.accuracy_pct),
    unitsOver: Number(summary.units_over ?? 0),
    unitsShort: Number(summary.units_short ?? 0),
  };
}
