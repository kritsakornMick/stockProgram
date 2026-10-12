import "server-only";

import { z } from "zod";

import { createAdminDb } from "@/lib/db/server";
import { logger } from "@/lib/logger";

// What a buyer may see (public.track_lookup): the status, the times of the steps, the carrier and
// its tracking number, the merchant's name and the recipient's name masked after its first
// character. Never a phone number, an address, the items, a price or an internal id.
const infoSchema = z.object({
  status: z.enum(["pending", "picking", "packed", "shipped", "cancelled"]),
  created_at: z.string(),
  picking_started_at: z.string().nullable(),
  packed_at: z.string().nullable(),
  shipped_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  carrier: z.string().nullable(),
  carrier_other: z.string().nullable(),
  carrier_tracking_no: z.string().nullable(),
  merchant_name: z.string(),
  recipient_masked: z.string(),
});

export type TrackingInfo = {
  status: "pending" | "picking" | "packed" | "shipped" | "cancelled";
  createdAt: string;
  pickingStartedAt: string | null;
  packedAt: string | null;
  shippedAt: string | null;
  cancelledAt: string | null;
  carrier: string | null;
  carrierOther: string | null;
  carrierTrackingNo: string | null;
  merchantName: string;
  recipientMasked: string;
};

// Looks a code up. Null covers every "nothing to show" case (malformed, unknown, tracking switched
// off, or a failure), so the page answers them all the same way.
export async function lookupTracking(
  code: string,
): Promise<TrackingInfo | null> {
  // The secret-key client is needed because the buyer is not signed in: track_lookup is callable
  // only by the server's secret key and returns nothing but the fields above.
  const admin = createAdminDb();
  const { data, error } = await admin.rpc("track_lookup", { p_code: code });
  if (error) {
    logger.error("tracking.lookup_failed", error);
    return null;
  }
  const parsed = infoSchema.safeParse(data);
  if (!parsed.success) return null;
  const value = parsed.data;
  return {
    status: value.status,
    createdAt: value.created_at,
    pickingStartedAt: value.picking_started_at,
    packedAt: value.packed_at,
    shippedAt: value.shipped_at,
    cancelledAt: value.cancelled_at,
    carrier: value.carrier,
    carrierOther: value.carrier_other,
    carrierTrackingNo: value.carrier_tracking_no,
    merchantName: value.merchant_name,
    recipientMasked: value.recipient_masked,
  };
}
