import { z } from "zod";

import { daysBetween } from "@/lib/report-dates";

// The brand-owner dashboard (docs/phase-3 B4). The caller never sends a customer id: the
// database functions take the customer from the signed-in user's own profile.

export const PORTAL_TABS = [
  "stock",
  "documents",
  "movement",
  "value",
  "sales",
] as const;
export type PortalTab = (typeof PORTAL_TABS)[number];

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const portalParamsSchema = z
  .object({
    tab: z.enum(PORTAL_TABS),
    q: z.string().trim().max(100),
    from: ymd,
    to: ymd,
    kind: z.enum(["all", "receive", "issue"]),
    activity: z.string().trim().max(200),
  })
  .refine(
    (value) => {
      const range = daysBetween(value.from, value.to);
      return range !== null && range >= 0 && range <= 365;
    },
    { message: "range" },
  );

export type PortalParams = z.infer<typeof portalParamsSchema>;

export type PortalKpis = {
  totalEaOnHand: number;
  skusWithStock: number;
  lotsNearBbd: number;
  expiredLots: number;
  receivedWeekEa: number;
  issuedWeekEa: number;
  openDocuments: number;
  // THB, formatted only. Stock in the DAMAGED location is not in the value.
  stockValueThb: number;
  lotsWithoutCost: number;
  salesMonthThb: number;
  grossProfitMonthThb: number;
};

export type PortalStockRow = {
  materialCode: string;
  description: string;
  lotNo: string | null;
  bbd: string | null;
  daysLeft: number | null;
  qtyEa: number;
  qtyDamagedEa: number;
  packDisplay: string;
  // THB per EA and the value of the sellable quantity; null while no cost is known.
  unitCost: number | null;
  valueThb: number | null;
};

export type PortalDocumentRow = {
  docNo: string;
  docType: "receive" | "issue";
  referenceNo: string | null;
  activity: string | null;
  docDate: string;
  deliveredDate: string | null;
  status: "open" | "closed";
  totalEa: number;
};

export type PortalMovementRow = {
  docType: string;
  materialCode: string;
  description: string;
  bbd: string | null;
  qtyEa: number;
  activity: string | null;
  receivedDate: string | null;
  invoiceNo: string | null;
  deliveredDate: string | null;
  deliveryDocNo: string | null;
  docNo: string | null;
  unitCost: number | null;
  valueThb: number | null;
};

export type PortalValueRow = {
  kind: "row" | "total";
  activity: string | null;
  issuedEa: number;
  valueThb: number;
  documents: number;
  rowsWithoutCost: number;
};

export type PortalSalesRow = {
  kind: "row" | "total";
  sku: string | null;
  name: string | null;
  qtyEa: number;
  revenueThb: number;
  costThb: number;
  grossProfitThb: number;
  marginPct: number | null;
  rowsWithoutPrice: number;
  rowsWithoutCost: number;
};

export type PortalData = {
  params: PortalParams;
  kpis: PortalKpis;
  stock: PortalStockRow[];
  documents: PortalDocumentRow[];
  movements: PortalMovementRow[];
  valueByActivity: PortalValueRow[];
  sales: PortalSalesRow[];
  // True when more rows exist than are shown (the Excel export has them all).
  truncated: boolean;
};

export const PORTAL_SHOWN_ROWS = 200;
