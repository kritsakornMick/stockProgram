import { describe, expect, it } from "vitest";

import {
  eventTimelineSteps,
  isShipmentEventCode,
  shipmentTimelineSteps,
} from "@/features/shipments/timeline";

const base = {
  createdAt: "2026-10-19T03:00:00Z",
  deliveredAt: null,
  carrierText: "Flash Express · TH123",
};

function states(status: Parameters<typeof shipmentTimelineSteps>[0]["status"]) {
  return shipmentTimelineSteps({ ...base, status }).map(
    (step) => `${step.key}:${step.state}`,
  );
}

describe("shipmentTimelineSteps", () => {
  it("marks the hand-over as the current step while the shipment waits", () => {
    expect(states("pending")).toEqual([
      "created:done",
      "shipped:current",
      "delivered:todo",
    ]);
  });

  it("marks delivery as the current step once the parcel is with the carrier", () => {
    const steps = shipmentTimelineSteps({ ...base, status: "shipped" });
    expect(steps.map((step) => `${step.key}:${step.state}`)).toEqual([
      "created:done",
      "shipped:done",
      "delivered:current",
    ]);
    expect(steps[1]?.note).toBe("Flash Express · TH123");
  });

  it("shows the delivery time when the parcel arrived", () => {
    const steps = shipmentTimelineSteps({
      ...base,
      status: "delivered",
      deliveredAt: "2026-10-20T05:00:00Z",
    });
    expect(steps.every((step) => step.state === "done")).toBe(true);
    expect(steps[2]?.at).toBe("2026-10-20T05:00:00Z");
  });

  it("ends a returned parcel in a red step and a cancelled shipment in a grey one", () => {
    expect(states("returned")).toEqual([
      "created:done",
      "shipped:done",
      "returned:cancelled",
    ]);
    expect(states("cancelled")).toEqual(["created:done", "cancelled:stopped"]);
  });
});

describe("eventTimelineSteps", () => {
  const at = (hour: number) => `2026-10-20T0${hour}:00:00Z`;
  const created = {
    occurredAt: at(1),
    code: "created" as const,
    carrier: null,
    location: null,
    message: "สร้างรายการส่ง",
  };
  const shipped = {
    occurredAt: at(2),
    code: "shipped" as const,
    carrier: "FLASH",
    location: null,
    message: "ส่งให้ขนส่งแล้ว",
  };

  it("shows the next step while the shipment waits or is on its way", () => {
    expect(
      eventTimelineSteps([created], "pending").map(
        (step) => `${step.label}:${step.state}`,
      ),
    ).toEqual(["สร้างรายการส่ง:done", "รอส่งให้ขนส่ง:current"]);
    expect(
      eventTimelineSteps([created, shipped], "shipped").map(
        (step) => `${step.label}:${step.state}`,
      ),
    ).toEqual([
      "สร้างรายการส่ง:done",
      "ส่งให้ขนส่งแล้ว:done",
      "ถึงผู้รับ:current",
    ]);
  });

  it("names the carrier on the shipped step and the actor only for staff", () => {
    const names = (code: string) => (code === "FLASH" ? "Flash Express" : code);
    const withSource = eventTimelineSteps(
      [{ ...shipped, source: "import" as const }],
      "delivered",
      { carrierName: names, withSource: true },
    );
    expect(withSource[0]?.lines).toEqual(["Flash Express", "นำเข้าไฟล์"]);
    const portal = eventTimelineSteps(
      [{ ...shipped, source: "import" as const }],
      "delivered",
      { carrierName: names },
    );
    expect(portal[0]?.lines).toEqual(["Flash Express"]);
  });

  it("ends a delivery in green, a return in red and a cancellation in grey, with no next step", () => {
    const delivered = {
      occurredAt: at(3),
      code: "delivered" as const,
      carrier: null,
      location: "Bangkok",
      message: "Signed",
    };
    const steps = eventTimelineSteps(
      [created, shipped, delivered],
      "delivered",
    );
    expect(steps.map((step) => step.state)).toEqual(["done", "done", "done"]);
    expect(steps[2]?.lines).toEqual(["Signed", "Bangkok"]);
    expect(
      eventTimelineSteps(
        [created, shipped, { ...delivered, code: "returned" as const }],
        "returned",
      ).map((step) => step.state),
    ).toEqual(["done", "done", "cancelled"]);
    expect(
      eventTimelineSteps(
        [
          created,
          { ...created, code: "cancelled" as const, occurredAt: at(2) },
        ],
        "cancelled",
      ).map((step) => step.state),
    ).toEqual(["done", "stopped"]);
  });

  it("uses the text of a note as its title", () => {
    const steps = eventTimelineSteps(
      [{ ...created, code: "note" as const, message: "แก้เลขพัสดุ" }],
      "delivered",
    );
    expect(steps[0]?.label).toBe("แก้เลขพัสดุ");
    expect(steps[0]?.lines).toEqual([]);
  });

  it("reads event codes safely", () => {
    expect(isShipmentEventCode("in_transit")).toBe(true);
    expect(isShipmentEventCode("hacked")).toBe(false);
    expect(isShipmentEventCode(null)).toBe(false);
  });
});
