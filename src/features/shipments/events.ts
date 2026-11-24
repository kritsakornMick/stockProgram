import "server-only";

import {
  isShipmentEventCode,
  type ShipmentEventView,
} from "@/features/shipments/timeline";
import { createGuardedClient } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { logger } from "@/lib/logger";

// The events of one shipment for its timeline. null = could not be read (the page then falls back
// to the computed steps). The staff function also returns the carrier raw payload and the actor; they are dropped here, so no page can show them.

const SOURCES = ["system", "staff", "import", "carrier"] as const;

function toSource(value: string): ShipmentEventView["source"] {
  return (SOURCES as readonly string[]).includes(value)
    ? (value as ShipmentEventView["source"])
    : undefined;
}

export async function loadShipmentEvents(
  issueId: string,
): Promise<ShipmentEventView[] | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await rpc(supabase, "shipment_events_list", {
    p_issue_id: issueId,
  });
  if (error) {
    logger.error("shipments.events_failed", error);
    return null;
  }
  return (data ?? []).flatMap((row) =>
    isShipmentEventCode(row.code)
      ? [
          {
            occurredAt: row.occurred_at,
            code: row.code,
            source: toSource(row.source),
            carrier: row.carrier,
            location: row.location,
            message: row.message,
          },
        ]
      : [],
  );
}

export async function loadPortalShipmentEvents(
  issueNo: string,
): Promise<ShipmentEventView[] | null> {
  const supabase = await createGuardedClient(["customer"]);
  const { data, error } = await rpc(supabase, "portal_shipment_events", {
    p_issue_no: issueNo,
  });
  if (error) {
    logger.error("portal.shipment_events_failed", error);
    return null;
  }
  return (data ?? []).flatMap((row) =>
    isShipmentEventCode(row.code)
      ? [
          {
            occurredAt: row.occurred_at,
            code: row.code,
            carrier: row.carrier,
            location: row.location,
            message: row.message,
          },
        ]
      : [],
  );
}
