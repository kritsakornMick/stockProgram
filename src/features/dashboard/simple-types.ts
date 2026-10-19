import type { RecentDocument } from "@/features/dashboard/types";

// Stock movement of one Bangkok day (pieces). No money.
export type MovementDay = {
  // YYYY-MM-DD
  day: string;
  qtyIn: number;
  qtyOut: number;
};

// The active products by stock status. normal + low + out = total.
export type StockStatusCounts = {
  total: number;
  normal: number;
  low: number;
  out: number;
};

// Data of the simple dashboard (docs/DESIGN.md v2.5, simple SKU flow): the stock on hand, the
// shipments waiting to go out, the shipments sent today, the last 7 days of stock in and out, the
// products by stock status, and a short list of recent documents.
export type SimpleDashboardData = {
  // The Bangkok date the numbers are for (YYYY-MM-DD).
  today: string;
  totalUnitsEa: number;
  skusWithStock: number;
  pendingShipments: number;
  shippedToday: number;
  // The last 7 Bangkok days, oldest first.
  movements: MovementDay[];
  stockStatus: StockStatusCounts;
  recent: RecentDocument[];
};
