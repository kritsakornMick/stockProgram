import "server-only";

import type { ReconciliationRow } from "@/features/stock/types";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";

// Read helpers for the stock pages. Each one creates its client through createGuardedClient, so a
// signed-out visitor never triggers anonymous queries (Phase 1 review MINOR-4).

export type WarehouseOption = { id: string; code: string; name: string };

export async function listWarehouseOptions(): Promise<WarehouseOption[]> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("warehouses")
    .select("id, code, name")
    .eq("is_active", true)
    .order("code");
  if (error) logger.error("stock.warehouse_options_failed", error);
  return data ?? [];
}

export async function loadReconciliation(
  receiptId: string,
): Promise<ReconciliationRow[]> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("get_receipt_reconciliation", {
    p_receipt_id: receiptId,
  });
  if (error) {
    logger.error("stock.reconciliation_failed", error);
    return [];
  }
  return (data ?? []).map((row) => ({
    productId: row.product_id,
    sku: row.sku,
    productName: row.product_name,
    lotNo: row.lot_no,
    expectedQty: row.expected_qty,
    receivedQty: row.received_qty,
    difference: row.difference,
    expectedExpiry: row.expected_expiry,
    receivedExpiry: row.received_expiry,
    status: row.status as ReconciliationRow["status"],
  }));
}
