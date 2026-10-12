// Data of the staff dashboard (docs/phase-3 B3). One object, so a single server action can refresh
// the whole screen. Every number is what the database functions of migration 20261008100003
// return; nothing is calculated in the browser.

export type DashboardKpis = {
  activeSkusWithStock: number;
  totalUnitsEa: number;
  lowStockCount: number;
  nearExpiryLots: number;
  expiredLotsOnHand: number;
  receiptsToday: number;
  unitsReceivedToday: number;
  unitsIssuedToday: number;
  openReceiptsWithDiscrepancy: number;
  openIssuesMissingDeliveryInfo: number;
  // THB, formatted only; pools without a known cost are not in the value.
  stockValueThb: number;
  lotsWithoutCost: number;
  // THB, this month (Bangkok), from the goods issues.
  salesMonthThb: number;
  grossProfitMonthThb: number;
};

// One day of the 30-day chart: EA in and out, and the sales (THB) from the goods issues.
export type DailyPoint = {
  day: string;
  qtyIn: number;
  qtyOut: number;
  revenueThb: number;
};

export type LowStockItem = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  customerCode: string;
  available: number;
  reorderPoint: number;
};

export type ExpiringItem = {
  productId: string;
  sku: string;
  name: string;
  customerCode: string;
  lotNo: string;
  expiryDate: string;
  daysLeft: number;
  onHand: number;
  locationCount: number;
};

export type PendingProblem =
  | "discrepancy"
  | "missing_delivery_info"
  | "missing_delivery_doc"
  | "missing_delivery_date";

export type PendingDocument = {
  kind: "receipt" | "issue";
  id: string;
  docNo: string;
  customerCode: string;
  referenceNo: string | null;
  problem: PendingProblem;
  createdAt: string;
};

// Recent activity grouped per document (a receipt, an issue, an order, a return, a transfer, an
// adjustment).
export type RecentDocument = {
  kind: "receipt" | "issue" | "order" | "return" | "transfer" | "adjustment";
  id: string;
  docNo: string | null;
  customerCode: string;
  lineCount: number;
  // Receipts and adjustments: the net change; issues: what left (negative); transfers: what moved.
  qtyEa: number;
  createdAt: string;
};

// The order numbers of the day (Phase 4): the status strip and the orders that need someone.
export type OrderKpis = {
  createdToday: number;
  pending: number;
  picking: number;
  packed: number;
  shippedToday: number;
  overdue: number;
};

export type OrderAction = {
  orderId: string;
  orderNo: string;
  customerCode: string;
  status: "pending" | "picking" | "packed" | "shipped" | "cancelled";
  kind: "overdue" | "to_ship" | "to_pick";
  slaDueAt: string;
};

// Things that wait for a person and are not stock or orders (Phase 5): a stock count submitted for
// approval, and (for an admin) the draft invoices of last month.
export type BillingAction = {
  kind: "count_approval" | "invoice_draft";
  refId: string;
  // the count number, or the billed month (YYYY-MM)
  label: string;
  // the warehouse code, or the customer code
  scopeCode: string;
  at: string;
};

export type DashboardData = {
  warehouseId: string | null;
  // The Bangkok date the numbers are for (YYYY-MM-DD).
  today: string;
  kpis: DashboardKpis;
  orders: OrderKpis;
  orderActions: OrderAction[];
  billingActions: BillingAction[];
  daily: DailyPoint[];
  lowStock: LowStockItem[];
  expiring: ExpiringItem[];
  pending: PendingDocument[];
  recent: RecentDocument[];
};

export const PENDING_PROBLEM_LABELS: Record<PendingProblem, string> = {
  discrepancy: "ยอดรับไม่ตรงกับ Invoice",
  missing_delivery_info: "ยังไม่มีเลขเอกสารส่งและวันที่ส่ง",
  missing_delivery_doc: "ยังไม่มีเลขเอกสารส่ง",
  missing_delivery_date: "ยังไม่มีวันที่ส่ง",
};
