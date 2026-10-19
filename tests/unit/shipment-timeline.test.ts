import { describe, expect, it } from "vitest";

import { shipmentTimelineSteps } from "@/features/shipments/timeline";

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
