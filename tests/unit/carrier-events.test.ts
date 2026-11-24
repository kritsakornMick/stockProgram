import { describe, expect, it } from "vitest";

import { nextDeliveryStatus, toIngestEvent } from "@/features/carriers/events";
import { pollCarriers } from "@/features/carriers/poll";
import { createFakeProvider } from "@/features/carriers/providers/fake";
import {
  createProviderRegistry,
  type CarrierEvent,
} from "@/features/carriers/providers/types";

const event = (
  trackingNo: string,
  code: CarrierEvent["code"],
  at = "2026-10-20T03:00:00Z",
): CarrierEvent => ({
  trackingNo,
  occurredAt: at,
  code,
  message: `msg ${code}`,
  location: "Bangkok",
  raw: { status: code },
});

describe("nextDeliveryStatus", () => {
  it("moves shipped to delivered and to returned", () => {
    expect(nextDeliveryStatus("shipped", "delivered")).toBe("delivered");
    expect(nextDeliveryStatus("shipped", "returned")).toBe("returned");
    expect(nextDeliveryStatus("delivered", "returned")).toBe("returned");
  });

  it("never moves backwards", () => {
    expect(nextDeliveryStatus("delivered", "in_transit")).toBe("delivered");
    expect(nextDeliveryStatus("delivered", "delivered")).toBe("delivered");
    expect(nextDeliveryStatus("returned", "delivered")).toBe("returned");
    expect(nextDeliveryStatus("returned", "out_for_delivery")).toBe("returned");
  });

  it("never touches pending or cancelled", () => {
    for (const code of ["delivered", "returned", "in_transit"] as const) {
      expect(nextDeliveryStatus("pending", code)).toBe("pending");
      expect(nextDeliveryStatus("cancelled", code)).toBe("cancelled");
    }
  });

  it("leaves a shipped parcel shipped for the in-between events", () => {
    for (const code of [
      "shipped",
      "in_transit",
      "out_for_delivery",
      "exception",
      "note",
    ] as const) {
      expect(nextDeliveryStatus("shipped", code)).toBe("shipped");
    }
  });
});

describe("toIngestEvent", () => {
  it("maps the fields to the database names and keeps the raw payload", () => {
    expect(toIngestEvent("FLASH", event("TH1", "delivered"))).toEqual({
      carrier: "FLASH",
      tracking_no: "TH1",
      occurred_at: "2026-10-20T03:00:00Z",
      code: "delivered",
      message: "msg delivered",
      location: "Bangkok",
      raw: { status: "delivered" },
    });
  });

  it("leaves out an empty message, location and raw", () => {
    expect(
      toIngestEvent("JT", {
        trackingNo: "TH2",
        occurredAt: "2026-10-20T03:00:00Z",
        code: "note",
        message: "",
        raw: null,
      }),
    ).toEqual({
      carrier: "JT",
      tracking_no: "TH2",
      occurred_at: "2026-10-20T03:00:00Z",
      code: "note",
    });
  });
});

describe("the provider registry", () => {
  it("is empty by default and keeps one provider per carrier code", () => {
    const registry = createProviderRegistry();
    expect(registry.list()).toEqual([]);
    registry.register(createFakeProvider([]));
    registry.register(createFakeProvider([]));
    expect(registry.list()).toHaveLength(1);
    registry.clear();
    expect(registry.list()).toEqual([]);
  });
});

describe("pollCarriers", () => {
  it("does nothing without providers", async () => {
    const summary = await pollCarriers({
      providers: [],
      loadShipped: () => Promise.reject(new Error("must not be called")),
      ingest: () => Promise.reject(new Error("must not be called")),
    });
    expect(summary).toEqual({ providers: 0 });
  });

  it("asks in batches, maps the events and sends them to the database", async () => {
    const provider = createFakeProvider([
      event("A1", "in_transit"),
      event("A3", "delivered"),
    ]);
    const sent: unknown[][] = [];
    const summary = await pollCarriers({
      providers: [provider],
      loadShipped: (carrier) => {
        expect(carrier).toBe("FLASH");
        return Promise.resolve(["A1", "A2", "A3"]);
      },
      ingest: (events) => {
        sent.push(events);
        return Promise.resolve({ inserted: events.length, delivered: 1 });
      },
    });
    expect(provider.calls).toEqual([["A1", "A2"], ["A3"]]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([
      expect.objectContaining({
        carrier: "FLASH",
        tracking_no: "A1",
        code: "in_transit",
      }),
      expect.objectContaining({
        carrier: "FLASH",
        tracking_no: "A3",
        code: "delivered",
      }),
    ]);
    expect(summary).toEqual({
      providers: 1,
      polled: 3,
      events: 2,
      ingested: { inserted: 2, delivered: 1 },
      failed: [],
    });
  });

  it("keeps going when one carrier fails and names it", async () => {
    const broken = createFakeProvider([], "JT");
    broken.track = () => Promise.reject(new Error("secret-url timeout"));
    const good = createFakeProvider([event("B1", "delivered")], "KERRY");
    const summary = await pollCarriers({
      providers: [broken, good],
      loadShipped: () => Promise.resolve(["B1"]),
      ingest: (events) => Promise.resolve({ inserted: events.length }),
    });
    expect(summary).toMatchObject({
      providers: 2,
      events: 1,
      ingested: { inserted: 1 },
      failed: ["JT"],
    });
    expect(JSON.stringify(summary)).not.toContain("secret-url");
  });
});
