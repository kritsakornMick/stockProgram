import "server-only";

import { loadExpectedCosts } from "@/features/products/prices";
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

export type ReceiptDetail = {
  id: string;
  receiptNo: string;
  status: "open" | "closed";
  customerId: string;
  customerCode: string;
  customerName: string;
  warehouseId: string;
  warehouseCode: string;
  supplierInvoiceNo: string | null;
  activityRef: string | null;
  receivedDate: string;
  note: string | null;
  discrepancyNote: string | null;
  createdAt: string;
  closedAt: string | null;
};

export type ReceiptLine = {
  id: number;
  createdAt: string;
  sku: string;
  productName: string;
  unit: string;
  lotNo: string | null;
  expiryDate: string | null;
  qtyEa: number;
  enteredUom: string | null;
  enteredQty: number | null;
  balanceAfter: number;
  locationCode: string;
  kind: "receive" | "import";
};

export type ExpectedLineRow = {
  productId: string;
  sku: string;
  productName: string;
  lotNo: string | null;
  expiryDate: string | null;
  expectedQty: number;
  // THB per EA from the invoice list, if it had a cost.
  unitCost: number | null;
};

export async function loadReceipt(id: string): Promise<{
  receipt: ReceiptDetail;
  expected: ExpectedLineRow[];
  lines: ReceiptLine[];
} | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [receipt, expected, lines] = await Promise.all([
    supabase
      .from("inbound_receipts")
      .select(
        "id, receipt_no, status, customer_id, warehouse_id, supplier_invoice_no, activity_ref, received_date, note, discrepancy_note, created_at, closed_at, customers(code, name), warehouses(code)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("inbound_receipt_expected")
      .select(
        "id, product_id, lot_no, expiry_date, expected_qty, products(sku, name)",
      )
      .eq("receipt_id", id)
      .order("product_id")
      .limit(2000),
    supabase
      .from("stock_movements")
      .select(
        "id, created_at, qty_change, entered_uom, entered_qty, balance_after, movement_type, products(sku, name, unit), locations(code), lots(lot_no, expiry_date)",
      )
      .eq("reference_id", id)
      .in("reference_type", ["inbound_receipt", "stock_import"])
      .order("id", { ascending: false })
      .limit(1000),
  ]);
  if (receipt.error) logger.error("receiving.detail_failed", receipt.error);
  if (expected.error) logger.error("receiving.expected_failed", expected.error);
  if (lines.error) logger.error("receiving.lines_failed", lines.error);
  const row = receipt.data;
  if (!row) return null;
  // The expected cost has no select grant; staff read it by function.
  const expectedCosts = await loadExpectedCosts(supabase, id);

  return {
    receipt: {
      id: row.id,
      receiptNo: row.receipt_no,
      status: row.status as "open" | "closed",
      customerId: row.customer_id,
      customerCode: row.customers?.code ?? "",
      customerName: row.customers?.name ?? "",
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouses?.code ?? "",
      supplierInvoiceNo: row.supplier_invoice_no,
      activityRef: row.activity_ref,
      receivedDate: row.received_date,
      note: row.note,
      discrepancyNote: row.discrepancy_note,
      createdAt: row.created_at,
      closedAt: row.closed_at,
    },
    expected: (expected.data ?? []).map((line) => ({
      productId: line.product_id,
      sku: line.products?.sku ?? "",
      productName: line.products?.name ?? "",
      lotNo: line.lot_no,
      expiryDate: line.expiry_date,
      expectedQty: line.expected_qty,
      unitCost: expectedCosts.get(line.id) ?? null,
    })),
    lines: (lines.data ?? []).map((line) => ({
      id: line.id,
      createdAt: line.created_at,
      sku: line.products?.sku ?? "",
      productName: line.products?.name ?? "",
      unit: line.products?.unit ?? "EA",
      lotNo: line.lots?.lot_no ?? null,
      expiryDate: line.lots?.expiry_date ?? null,
      qtyEa: line.qty_change,
      enteredUom: line.entered_uom,
      enteredQty: line.entered_qty,
      balanceAfter: line.balance_after,
      locationCode: line.locations?.code ?? "",
      kind: line.movement_type === "import" ? "import" : "receive",
    })),
  };
}

export type IssueDetail = {
  id: string;
  issueNo: string;
  status: "open" | "closed";
  customerId: string;
  customerCode: string;
  customerName: string;
  warehouseId: string;
  warehouseCode: string;
  deliveryDocNo: string | null;
  activityRef: string | null;
  shipTo: string | null;
  deliveredDate: string | null;
  note: string | null;
  createdAt: string;
  closedAt: string | null;
};

export type IssueLine = {
  id: number;
  createdAt: string;
  sku: string;
  productName: string;
  unit: string;
  lotNo: string | null;
  expiryDate: string | null;
  qtyEa: number;
  enteredUom: string | null;
  enteredQty: number | null;
  locationCode: string;
  reason: string | null;
};

export async function loadIssue(
  id: string,
): Promise<{ issue: IssueDetail; lines: IssueLine[] } | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [issue, lines] = await Promise.all([
    supabase
      .from("outbound_issues")
      .select(
        "id, issue_no, status, customer_id, warehouse_id, delivery_doc_no, activity_ref, ship_to, delivered_date, note, created_at, closed_at, customers(code, name), warehouses(code)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("stock_movements")
      .select(
        "id, created_at, qty_change, entered_uom, entered_qty, reason, products(sku, name, unit), locations(code), lots(lot_no, expiry_date)",
      )
      .eq("reference_id", id)
      .eq("reference_type", "outbound_issue")
      .order("id", { ascending: false })
      .limit(1000),
  ]);
  if (issue.error) logger.error("issues.detail_failed", issue.error);
  if (lines.error) logger.error("issues.lines_failed", lines.error);
  const row = issue.data;
  if (!row) return null;
  return {
    issue: {
      id: row.id,
      issueNo: row.issue_no,
      status: row.status as "open" | "closed",
      customerId: row.customer_id,
      customerCode: row.customers?.code ?? "",
      customerName: row.customers?.name ?? "",
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouses?.code ?? "",
      deliveryDocNo: row.delivery_doc_no,
      activityRef: row.activity_ref,
      shipTo: row.ship_to,
      deliveredDate: row.delivered_date,
      note: row.note,
      createdAt: row.created_at,
      closedAt: row.closed_at,
    },
    lines: (lines.data ?? []).map((line) => ({
      id: line.id,
      createdAt: line.created_at,
      sku: line.products?.sku ?? "",
      productName: line.products?.name ?? "",
      unit: line.products?.unit ?? "EA",
      lotNo: line.lots?.lot_no ?? null,
      expiryDate: line.lots?.expiry_date ?? null,
      qtyEa: line.qty_change,
      enteredUom: line.entered_uom,
      enteredQty: line.entered_qty,
      locationCode: line.locations?.code ?? "",
      reason: line.reason,
    })),
  };
}
