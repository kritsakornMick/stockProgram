import type { RecentDocument } from "@/features/dashboard/types";

// Data of the simple dashboard (docs/DESIGN.md v2.5, simple SKU flow): the stock on hand, the
// shipments waiting to go out, the shipments sent today, and a short list of recent documents.
export type SimpleDashboardData = {
  // The Bangkok date the numbers are for (YYYY-MM-DD).
  today: string;
  totalUnitsEa: number;
  skusWithStock: number;
  pendingShipments: number;
  shippedToday: number;
  recent: RecentDocument[];
};
