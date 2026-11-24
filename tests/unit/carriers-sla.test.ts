import { describe, expect, it } from "vitest";

import {
  CARRIERS,
  carrierLabel,
  carrierTrackingUrl,
  isCarrierCode,
  isTrackingNo,
} from "@/lib/carriers";
import { isOverdue, slaText } from "@/lib/order-sla";

describe("carriers", () => {
  it("has the ten carriers of the list", () => {
    expect(CARRIERS.map((c) => c.code)).toEqual([
      "FLASH",
      "JT",
      "KERRY",
      "THAIPOST",
      "SPX",
      "NINJA",
      "BEST",
      "LALAMOVE",
      "OWN",
      "OTHER",
    ]);
  });

  it("knows the codes the database accepts", () => {
    expect(isCarrierCode("FLASH")).toBe(true);
    expect(isCarrierCode("flash")).toBe(false);
    expect(isCarrierCode("DHL")).toBe(false);
  });

  it("labels a carrier, and shows the typed name for OTHER", () => {
    expect(carrierLabel("KERRY")).toBe("Kerry Express (KEX)");
    expect(carrierLabel("OTHER", "ขนส่งท้องถิ่น")).toBe("ขนส่งท้องถิ่น");
    expect(carrierLabel(null)).toBe("-");
  });

  it("builds a tracking link only for a real tracking number", () => {
    expect(carrierTrackingUrl("FLASH", "TH0123456789")).toBe(
      "https://www.flashexpress.co.th/fle/tracking?se=TH0123456789",
    );
    expect(carrierTrackingUrl("OWN", "ABC123")).toBeNull();
    expect(carrierTrackingUrl("FLASH", "x&y=1")).toBeNull();
    expect(carrierTrackingUrl("FLASH", "javascript:alert(1)")).toBeNull();
    expect(carrierTrackingUrl("NOPE", "ABC123")).toBeNull();
    expect(carrierTrackingUrl("FLASH", null)).toBeNull();
  });

  it("checks tracking numbers like the database does", () => {
    expect(isTrackingNo("EX123456789TH")).toBe(true);
    expect(isTrackingNo("AB")).toBe(false);
    expect(isTrackingNo("TH 123")).toBe(false);
  });
});

describe("order deadline display", () => {
  const now = new Date("2026-10-12T10:00:00Z");

  it("is overdue only while the order is open and the time has passed", () => {
    expect(isOverdue("pending", "2026-10-12T09:00:00Z", now)).toBe(true);
    expect(isOverdue("packed", "2026-10-12T09:00:00Z", now)).toBe(true);
    expect(isOverdue("pending", "2026-10-12T11:00:00Z", now)).toBe(false);
    expect(isOverdue("shipped", "2026-10-12T09:00:00Z", now)).toBe(false);
    expect(isOverdue("cancelled", "2026-10-12T09:00:00Z", now)).toBe(false);
  });

  it("says how late or how much time is left", () => {
    expect(slaText("pending", "2026-10-12T07:00:00Z", now)).toBe(
      "เกินกำหนด 3 ชม.",
    );
    expect(slaText("picking", "2026-10-12T10:20:00Z", now)).toBe(
      "เหลือ 20 นาที",
    );
    expect(slaText("picking", "2026-10-12T15:00:00Z", now)).toBe("เหลือ 5 ชม.");
    expect(slaText("shipped", "2026-10-12T15:00:00Z", now)).toBeNull();
  });
});

describe("carrierShortLabel", () => {
  it("drops the service in brackets and keeps the typed name for OTHER", async () => {
    const { carrierShortLabel } = await import("@/lib/carriers");
    expect(carrierShortLabel("THAIPOST")).toBe("ไปรษณีย์ไทย");
    expect(carrierShortLabel("FLASH")).toBe("Flash Express");
    expect(carrierShortLabel("OTHER", "ขนส่งท้องถิ่น")).toBe("ขนส่งท้องถิ่น");
    expect(carrierShortLabel(null)).toBe("-");
  });
});
