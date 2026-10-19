import "server-only";

import { toShipmentRow } from "@/features/shipments/queries";
import {
  toScanShipment,
  type ScanShipment,
} from "@/features/shipments/scan-types";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { bangkokDay } from "@/lib/dates";
import { logger } from "@/lib/logger";

// Reads of the dispatch scan screen, shared by its page (first paint) and its server actions.

export const SUGGESTIONS = 20;
export const UNSCANNED_LIMIT = 200;

// Shipments of the given statuses, in that order (waiting ones first, then shipped ones, which can
// still be corrected). null = could not be read.
export async function listScanShipments(
  search: string | null,
  customerId: string | null,
  limit: number,
  statuses: readonly ("pending" | "shipped")[],
): Promise<ScanShipment[] | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const found: ScanShipment[] = [];
  for (const status of statuses) {
    const { data, error } = await rpc(supabase, "shipments_list", {
      p_customer_id: customerId,
      p_status: status,
      p_search: search,
      p_limit: limit,
    });
    if (error) {
      logger.error("shipments.scan_list_failed", error);
      return null;
    }
    found.push(
      ...(data ?? []).map((row) => toScanShipment(toShipmentRow(row))),
    );
  }
  return found;
}

// "ยังไม่ได้ยิง": every waiting shipment (created up to today), oldest first.
export async function loadUnscanned(
  customerId: string | null,
): Promise<{ shipments: ScanShipment[]; truncated: boolean } | null> {
  const found = await listScanShipments(null, customerId, UNSCANNED_LIMIT, [
    "pending",
  ]);
  if (!found) return null;
  return {
    shipments: found.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    truncated: found.length >= UNSCANNED_LIMIT,
  };
}

// How many parcels were handed to a carrier today (Bangkok day): the "shipped" events of today.
export async function countShippedToday(): Promise<number> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const day = bangkokDay(new Date());
  const { count, error } = await supabase
    .from("shipment_events")
    .select("id", { count: "exact", head: true })
    .eq("code", "shipped")
    .gte("occurred_at", new Date(`${day}T00:00:00+07:00`).toISOString());
  if (error) {
    logger.error("shipments.scan_count_failed", error);
    return 0;
  }
  return count ?? 0;
}
