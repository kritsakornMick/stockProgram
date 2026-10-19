import type { CarrierEvent } from "@/features/carriers/providers/types";
import type { ShipmentStatus } from "@/features/shipments/status";

// How a carrier event moves delivery_status. The database does the real work in
// ingest_carrier_events; this is the same rule in TypeScript so the docs and the unit tests agree
// with it.
//   shipped             -> delivered   on "delivered"
//   shipped / delivered -> returned    on "returned"
// Pending and cancelled shipments are never touched, and a status never moves backwards: a late
// "in transit" after the delivery, or a "delivered" after a return, only adds history.
export function nextDeliveryStatus(
  current: ShipmentStatus,
  code: CarrierEvent["code"],
): ShipmentStatus {
  if (code === "delivered" && current === "shipped") return "delivered";
  if (
    code === "returned" &&
    (current === "shipped" || current === "delivered")
  ) {
    return "returned";
  }
  return current;
}

// An event as ingest_carrier_events takes it.
export type IngestEvent = {
  carrier: string;
  tracking_no: string;
  occurred_at: string;
  code: CarrierEvent["code"];
  message?: string;
  location?: string;
  raw?: unknown;
};

export function toIngestEvent(
  carrier: string,
  event: CarrierEvent,
): IngestEvent {
  return {
    carrier,
    tracking_no: event.trackingNo,
    occurred_at: event.occurredAt,
    code: event.code,
    ...(event.message ? { message: event.message.slice(0, 500) } : {}),
    ...(event.location ? { location: event.location.slice(0, 200) } : {}),
    ...(event.raw === undefined || event.raw === null
      ? {}
      : { raw: event.raw }),
  };
}
