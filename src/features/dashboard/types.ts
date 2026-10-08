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

// Recent activity grouped per document (a receipt, an issue, a transfer, an adjustment).
export type RecentDocument = {
  kind: "receipt" | "issue" | "transfer" | "adjustment";
  id: string;
  docNo: string | null;
  customerCode: string;
  lineCount: number;
  // Receipts and adjustments: the net change; issues: what left (negative); transfers: what moved.
  qtyEa: number;
  createdAt: string;
};

export type DashboardData = {
  warehouseId: string | null;
  // The Bangkok date the numbers are for (YYYY-MM-DD).
  today: string;
  kpis: DashboardKpis;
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
