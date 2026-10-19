import type { TimelineState } from "@/components/timeline";
import type { ShipmentStatus } from "@/features/shipments/status";

export type ShipmentTimelineStep = {
  key: "created" | "shipped" | "delivered" | "returned" | "cancelled";
  label: string;
  state: TimelineState;
  // The time of the step when it is known, otherwise a short Thai line about it.
  at: string | null;
  note: string | null;
};

// The steps of a shipment for the customer's shipment page: created, handed to the carrier,
// delivered. A returned parcel ends in a red step, a cancelled shipment in a grey one. Only the
// times the portal already shows are used (created, delivered); the hand-over has no time of its
// own, so it shows the carrier instead.
export function shipmentTimelineSteps(input: {
  status: ShipmentStatus;
  createdAt: string;
  deliveredAt: string | null;
  carrierText: string | null;
}): ShipmentTimelineStep[] {
  const created: ShipmentTimelineStep = {
    key: "created",
    label: "สร้างรายการส่ง",
    state: "done",
    at: input.createdAt,
    note: null,
  };
  if (input.status === "cancelled") {
    return [
      created,
      {
        key: "cancelled",
        label: "ยกเลิกรายการส่ง",
        state: "stopped",
        at: null,
        note: "สินค้ากลับเข้าสต็อกแล้ว",
      },
    ];
  }
  const handedOver = input.status !== "pending";
  const shipped: ShipmentTimelineStep = {
    key: "shipped",
    label: handedOver ? "ส่งให้ขนส่งแล้ว" : "รอส่งให้ขนส่ง",
    state: handedOver ? "done" : "current",
    at: null,
    note: handedOver
      ? (input.carrierText ?? "ส่งออกจากคลังแล้ว")
      : "คลังกำลังเตรียมสินค้า",
  };
  if (input.status === "returned") {
    return [
      created,
      shipped,
      {
        key: "returned",
        label: "ตีกลับ",
        state: "cancelled",
        at: null,
        note: "พัสดุถูกส่งกลับ ติดต่อ Pinnacle Express หากต้องการส่งใหม่",
      },
    ];
  }
  return [
    created,
    shipped,
    {
      key: "delivered",
      label:
        input.status === "delivered"
          ? "ถึงผู้รับแล้ว"
          : input.status === "shipped"
            ? "กำลังจัดส่ง"
            : "ถึงผู้รับ",
      state:
        input.status === "delivered"
          ? "done"
          : input.status === "shipped"
            ? "current"
            : "todo",
      at: input.status === "delivered" ? input.deliveredAt : null,
      note:
        input.status === "delivered"
          ? input.deliveredAt
            ? null
            : "ส่งถึงแล้ว"
          : input.status === "shipped"
            ? "รอขนส่งยืนยันการส่งถึง"
            : "ยังไม่ได้ส่ง",
    },
  ];
}
