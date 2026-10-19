import { z } from "zod";

import type { PortalShipmentRow } from "@/features/shipments/export-columns";
import { daysBetween } from "@/lib/report-dates";

// The brand-owner dashboard (docs/phase-3 B4). The caller never sends a customer id: the
// database functions take the customer from the signed-in user's own profile.

// The brand owner sees quantities, receipts and shipments, never money (owner decision 2026-10-14),
// so there is no sales tab and no value tab.
export const PORTAL_TABS = ["stock", "received", "shipments"] as const;
export type PortalTab = (typeof PORTAL_TABS)[number];

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const portalParamsSchema = z
  .object({
    tab: z.enum(PORTAL_TABS),
    q: z.string().trim().max(100),
    from: ymd,
    to: ymd,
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
  // Orders that are not shipped or cancelled yet, and orders shipped since Monday.
  ordersInProgress: number;
  shippedWeek: number;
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
  // A presigned link to the photo of the product, or null (no photo, or photos are not set up).
  imageUrl: string | null;
};

// A receipt line: what came in, when, under which document of the brand owner.
export type PortalReceivedRow = {
  materialCode: string;
  description: string;
  bbd: string | null;
  qtyEa: number;
  receivedDate: string | null;
  invoiceNo: string | null;
  docNo: string | null;
};

export type PortalData = {
  params: PortalParams;
  kpis: PortalKpis;
  stock: PortalStockRow[];
  received: PortalReceivedRow[];
  shipments: PortalShipmentRow[];
  // True when more rows exist than are shown (the Excel export has them all).
  truncated: boolean;
};

export const PORTAL_SHOWN_ROWS = 200;
