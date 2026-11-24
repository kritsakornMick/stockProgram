import { describe, expect, it } from "vitest";

import { activeNav, buildStaffNav } from "@/components/nav-items";
import {
  ALL_FEATURES_ON,
  FEATURE_DEFINITIONS,
  parseFeatures,
  type Features,
} from "@/lib/features";

// The dev defaults of the simple flow: the four larger features and serials/invoice receiving off.
const SIMPLE: Features = {
  lots: true,
  serials: false,
  invoiceReceiving: false,
  portal: true,
  orders: false,
  counts: false,
  billing: false,
  packSizes: false,
  advancedTools: false,
  consumers: false,
};

const MAIN_LABELS = [
  "Dashboard",
  "สินค้า",
  "รับสินค้า",
  "ส่งของออก",
  "สต็อกคงเหลือ",
  "รายงาน",
];

// Every combination of the ten switches.
const COMBINATIONS: Features[] = [];
for (let mask = 0; mask < 1024; mask++) {
  const bit = (index: number) => (mask & (1 << index)) !== 0;
  COMBINATIONS.push({
    lots: bit(0),
    serials: bit(1),
    invoiceReceiving: bit(2),
    portal: bit(3),
    orders: bit(4),
    counts: bit(5),
    billing: bit(6),
    packSizes: bit(7),
    advancedTools: bit(8),
    consumers: bit(9),
  });
}

describe("staff navigation of the simple flow", () => {
  it.each(COMBINATIONS)(
    "has the 6 main items (Dashboard first) whatever the switches are (%o)",
    (features) => {
      for (const role of ["staff", "admin"] as const) {
        expect(buildStaffNav(role, features).main.map((i) => i.label)).toEqual(
          MAIN_LABELS,
        );
      }
    },
  );

  it("with the simple switches staff have no เพิ่มเติม items and admins have exactly four", () => {
    expect(buildStaffNav("staff", SIMPLE).more).toEqual([]);
    expect(buildStaffNav("admin", SIMPLE).more.map((i) => i.label)).toEqual([
      "ผู้ใช้",
      "เจ้าของสินค้า",
      "ตั้งค่า",
      "ประวัติการแก้ไข",
    ]);
  });

  it("does not link the hidden screens", () => {
    const hrefs = [
      ...buildStaffNav("admin", SIMPLE).main,
      ...buildStaffNav("admin", SIMPLE).more,
    ].map((i) => i.href);
    for (const hidden of [
      "/orders",
      "/counts",
      "/serials",
      "/receiving",
      "/scan",
      "/scan/move",
      "/labels",
      "/stock/import",
      "/stock/adjust",
      "/admin/billing",
      "/admin/warehouses",
      "/returns",
    ]) {
      expect(hrefs).not.toContain(hidden);
    }
  });

  it("brings each larger feature back as an item when its switch is on", () => {
    const labels = (features: Partial<Features>) =>
      buildStaffNav("admin", { ...SIMPLE, ...features }).more.map(
        (i) => i.label,
      );
    expect(labels({ orders: true })).toContain("ออเดอร์");
    expect(labels({ counts: true })).toContain("นับสต็อก");
    expect(labels({ billing: true })).toContain("ค่าบริการ");
    expect(labels({ serials: true })).toContain("Serial");
    expect(labels({ advancedTools: true })).toEqual([
      "ย้ายสต็อก",
      "สแกนค้นหา",
      "พิมพ์ป้าย QR",
      "นำเข้าสต็อกจากไฟล์",
      "ผู้ใช้",
      "เจ้าของสินค้า",
      "ตั้งค่า",
      "ประวัติการแก้ไข",
      "จัดการคลัง",
    ]);
    expect(labels({ invoiceReceiving: true })).toContain(
      "ใบรับสินค้า (ตาม Invoice)",
    );
    // staff get the larger features that are on, but never the admin items
    expect(
      buildStaffNav("staff", ALL_FEATURES_ON).more.map((i) => i.label),
    ).toEqual([
      "ใบรับสินค้า (ตาม Invoice)",
      "ออเดอร์",
      "นับสต็อก",
      "Serial",
      "ย้ายสต็อก",
      "สแกนค้นหา",
      "พิมพ์ป้าย QR",
      "นำเข้าสต็อกจากไฟล์",
    ]);
  });

  it("lots, portal and pack sizes have no menu item of their own", () => {
    const base = buildStaffNav("admin", SIMPLE);
    const off = buildStaffNav("admin", {
      ...SIMPLE,
      lots: false,
      portal: false,
      packSizes: true,
    });
    expect(off).toEqual(base);
  });
});

describe("feature switches", () => {
  it("every switch has a setting key, a label and a hint", () => {
    expect(FEATURE_DEFINITIONS.map((d) => d.key).sort()).toEqual(
      Object.keys(ALL_FEATURES_ON).sort(),
    );
    for (const definition of FEATURE_DEFINITIONS) {
      expect(definition.setting).toMatch(/^feature_[a-z_]+$/);
      expect(definition.label.length).toBeGreaterThan(0);
      expect(definition.hint.length).toBeGreaterThan(0);
    }
  });

  it("reads the answer of app_features()", () => {
    expect(
      parseFeatures({
        lots: true,
        serials: false,
        invoice_receiving: false,
        portal: true,
        orders: false,
        counts: false,
        billing: false,
        pack_sizes: false,
        advanced_tools: false,
      }),
    ).toEqual(SIMPLE);
  });

  it("treats the four newer keys as on when they are missing, and anything unreadable as all on", () => {
    expect(
      parseFeatures({
        lots: true,
        serials: true,
        invoice_receiving: true,
        portal: true,
      }),
    ).toEqual({ ...ALL_FEATURES_ON, consumers: false });
    expect(parseFeatures(null)).toEqual(ALL_FEATURES_ON);
    expect(parseFeatures({ lots: "yes" })).toEqual(ALL_FEATURES_ON);
  });
});

describe("activeNav", () => {
  const nav = buildStaffNav("admin", { ...ALL_FEATURES_ON });

  it("finds the main item of a page", () => {
    expect(activeNav("/dashboard", nav).main).toBe("/dashboard");
    expect(activeNav("/products", nav).main).toBe("/products");
    expect(activeNav("/products/abc/edit", nav).main).toBe("/products");
    expect(activeNav("/receiving/quick", nav).main).toBe("/receiving/quick");
    expect(activeNav("/shipments", nav).main).toBe("/shipments");
    expect(activeNav("/shipments/new", nav).main).toBe("/shipments");
    expect(activeNav("/shipments/abc", nav).main).toBe("/shipments");
    expect(activeNav("/reports/stock", nav).main).toBe("/reports");
    expect(activeNav("/stock/adjust", nav).main).toBe("/stock");
  });

  it("the longest prefix wins: pages of เพิ่มเติม do not light a main item", () => {
    expect(activeNav("/admin/settings", nav).more).toBe("/admin/settings");
    expect(activeNav("/admin/billing/invoices/abc", nav).more).toBe(
      "/admin/billing",
    );
    expect(activeNav("/admin/audit", nav).more).toBe("/admin/audit");
    expect(activeNav("/serials", nav).more).toBe("/serials");
    expect(activeNav("/counts/new", nav).more).toBe("/counts");
    expect(activeNav("/orders", nav).more).toBe("/orders");
  });

  it("no item for an unknown path", () => {
    expect(activeNav("/nothing", nav)).toEqual({ main: null, more: null });
  });
});
