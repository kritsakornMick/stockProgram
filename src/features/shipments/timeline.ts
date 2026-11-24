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

// ---------------------------------------------------------------------------------------------
// The timeline from shipment events (shipment_events). The staff detail page and the customer
// portal both use it; the computed steps above stay only as the fallback when the events could not
// be read.
// ---------------------------------------------------------------------------------------------

export type ShipmentEventCode =
  | "created"
  | "shipped"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "returned"
  | "cancelled"
  | "exception"
  | "note";

// An event as a screen needs it. `source` is only known to staff.
export type ShipmentEventView = {
  occurredAt: string;
  code: ShipmentEventCode;
  source?: "system" | "staff" | "import" | "carrier";
  carrier: string | null;
  location: string | null;
  message: string | null;
};

const EVENT_CODES: readonly ShipmentEventCode[] = [
  "created",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "returned",
  "cancelled",
  "exception",
  "note",
];

export function isShipmentEventCode(
  value: unknown,
): value is ShipmentEventCode {
  return (
    typeof value === "string" &&
    (EVENT_CODES as readonly string[]).includes(value)
  );
}

export const EVENT_LABELS: Record<ShipmentEventCode, string> = {
  created: "สร้างรายการส่ง",
  shipped: "ส่งให้ขนส่งแล้ว",
  in_transit: "อยู่ระหว่างขนส่ง",
  out_for_delivery: "กำลังนำจ่าย",
  delivered: "ถึงผู้รับแล้ว",
  returned: "ตีกลับ",
  cancelled: "ยกเลิกรายการส่ง",
  exception: "พบปัญหาในการส่ง",
  note: "บันทึก",
};

export const EVENT_SOURCE_LABELS: Record<
  NonNullable<ShipmentEventView["source"]>,
  string
> = {
  system: "ระบบ",
  staff: "พนักงาน",
  import: "นำเข้าไฟล์",
  carrier: "ขนส่งแจ้ง",
};

function eventState(code: ShipmentEventCode): TimelineState {
  if (code === "returned" || code === "exception") return "cancelled";
  if (code === "cancelled") return "stopped";
  return "done";
}

// One step per event, oldest first, then (while the parcel is still on its way) the step that is
// next. `carrierName` turns a carrier code into its label; `withSource` adds who reported an event
// (staff pages only).
export function eventTimelineSteps(
  events: readonly ShipmentEventView[],
  status: ShipmentStatus,
  options: {
    carrierName?: (code: string) => string;
    withSource?: boolean;
  } = {},
): TimelineStepLike[] {
  const carrierName = options.carrierName ?? ((code: string) => code);
  const steps: TimelineStepLike[] = events.map((event, index) => {
    const label =
      event.code === "note" && event.message
        ? event.message
        : EVENT_LABELS[event.code];
    const lines: string[] = [];
    if (event.message && event.message !== label) lines.push(event.message);
    if (event.location) lines.push(event.location);
    if (event.code === "shipped" && event.carrier) {
      lines.push(carrierName(event.carrier));
    }
    if (options.withSource && event.source) {
      lines.push(EVENT_SOURCE_LABELS[event.source]);
    }
    return {
      key: `e${index}-${event.code}`,
      label,
      state: eventState(event.code),
      at: event.occurredAt,
      lines,
    };
  });

  if (status === "pending") {
    steps.push({
      key: "next-shipped",
      label: "รอส่งให้ขนส่ง",
      state: "current",
      at: null,
      lines: ["คลังกำลังเตรียมสินค้า"],
    });
  } else if (status === "shipped") {
    steps.push({
      key: "next-delivered",
      label: "ถึงผู้รับ",
      state: "current",
      at: null,
      lines: ["รอขนส่งยืนยันการส่งถึง"],
    });
  }
  return steps;
}

export type TimelineStepLike = {
  key: string;
  label: string;
  state: TimelineState;
  // null for the "next" step that has not happened yet
  at: string | null;
  lines: string[];
};
