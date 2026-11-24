import type { StatusKey } from "@/lib/status";

// The five statuses of a shipment (docs/simple-flow-contracts.md): `delivery_status` of an
// outbound issue that has a recipient.
export const SHIPMENT_STATUSES = [
  "pending",
  "shipped",
  "delivered",
  "returned",
  "cancelled",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  pending: "รอส่ง",
  shipped: "ส่งแล้ว",
  delivered: "ถึงแล้ว",
  returned: "ตีกลับ",
  cancelled: "ยกเลิก",
};

export function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return (
    typeof value === "string" &&
    (SHIPMENT_STATUSES as readonly string[]).includes(value)
  );
}

export function shipmentStatusKey(status: ShipmentStatus): StatusKey {
  return `shipment.${status}` as StatusKey;
}

// What a person may do next (the transitions of the contracts document). Undo (back to "ส่งแล้ว")
// is only possible on the Bangkok day the status was set: the database decides, the screen offers it
// only when the status was changed today (`changedToday`), so nobody meets an error later.
export type ShipmentActions = {
  setTracking: boolean;
  markDelivered: boolean;
  markReturned: boolean;
  cancel: boolean;
  undo: boolean;
};

export function shipmentActions(
  status: ShipmentStatus,
  changedToday: boolean = true,
): ShipmentActions {
  return {
    setTracking: status === "pending" || status === "shipped",
    markDelivered: status === "shipped",
    markReturned: status === "shipped" || status === "delivered",
    cancel: status === "pending",
    undo: (status === "delivered" || status === "returned") && changedToday,
  };
}
