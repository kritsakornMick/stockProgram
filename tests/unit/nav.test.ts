import { describe, expect, it } from "vitest";

import { activeNav, buildStaffNav } from "@/components/nav-items";
import { ALL_FEATURES_ON, parseFeatures, type Features } from "@/lib/features";

const MAIN_LABELS = [
  "สินค้า",
  "รับสินค้า",
  "เบิก/ขาย",
  "โอนย้าย",
  "สต็อกคงเหลือ",
  "รายงาน",
];

// every combination of the four switches
const COMBINATIONS: Features[] = [];
for (const lots of [true, false]) {
  for (const serials of [true, false]) {
    for (const invoiceReceiving of [true, false]) {
      for (const portal of [true, false]) {
        COMBINATIONS.push({ lots, serials, invoiceReceiving, portal });
      }
    }
  }
}

describe("staff navigation (DESIGN v2.4)", () => {
  it.each(COMBINATIONS)(
    "has exactly the 6 main items whatever the switches are (%o)",
    (features) => {
      for (const role of ["staff", "admin"] as const) {
        expect(buildStaffNav(role, features).main.map((i) => i.label)).toEqual(
          MAIN_LABELS,
        );
      }
    },
  );

  it("puts everything else under เพิ่มเติม", () => {
    const labels = buildStaffNav("staff", ALL_FEATURES_ON).more.map(
      (i) => i.label,
    );
    expect(labels).toEqual([
      "ใบรับสินค้า (ตาม Invoice)",
      "ปรับยอด",
      "นำเข้าไฟล์",
      "Serial",
      "พิมพ์ QR",
    ]);
  });

  it("shows the admin items only to admins", () => {
    const staff = buildStaffNav("staff", ALL_FEATURES_ON).more.map(
      (i) => i.label,
    );
    const admin = buildStaffNav("admin", ALL_FEATURES_ON).more.map(
      (i) => i.label,
    );
    for (const label of [
      "ตั้งค่า",
      "ผู้ใช้",
      "เจ้าของสินค้า",
      "คลังสินค้า",
      "ค่าบริการ",
      "ประวัติการแก้ไข",
    ]) {
      expect(staff).not.toContain(label);
      expect(admin).toContain(label);
    }
  });

  it("hides the Serial item when serials are off and the invoice item when receiving by invoice is off", () => {
    const noSerial = buildStaffNav("admin", {
      ...ALL_FEATURES_ON,
      serials: false,
    }).more.map((i) => i.label);
    expect(noSerial).not.toContain("Serial");
    expect(noSerial).toContain("ใบรับสินค้า (ตาม Invoice)");

    const noInvoice = buildStaffNav("admin", {
      ...ALL_FEATURES_ON,
      invoiceReceiving: false,
    }).more.map((i) => i.label);
    expect(noInvoice).not.toContain("ใบรับสินค้า (ตาม Invoice)");
    expect(noInvoice).toContain("Serial");
  });

  it("lots and portal have no menu item of their own", () => {
    const base = buildStaffNav("admin", ALL_FEATURES_ON);
    const off = buildStaffNav("admin", {
      ...ALL_FEATURES_ON,
      lots: false,
      portal: false,
    });
    expect(off).toEqual(base);
  });
});

describe("activeNav", () => {
  const nav = buildStaffNav("admin", ALL_FEATURES_ON);

  it("finds the main item of a page", () => {
    expect(activeNav("/products", nav).main).toBe("/products");
    expect(activeNav("/products/abc/edit", nav).main).toBe("/products");
    expect(activeNav("/receiving/quick", nav).main).toBe("/receiving/quick");
    expect(activeNav("/receiving/123", nav).main).toBe("/receiving/quick");
    expect(activeNav("/reports/sales", nav).main).toBe("/reports");
    expect(activeNav("/scan/move", nav).main).toBe("/scan/move");
  });

  it("counts live under the stock item", () => {
    expect(activeNav("/counts", nav)).toEqual({ main: "/stock", more: null });
    expect(activeNav("/counts/abc/scan", nav).main).toBe("/stock");
    expect(activeNav("/counts/new", nav).main).toBe("/stock");
  });

  it("the longest prefix wins: pages of เพิ่มเติม do not light the main item", () => {
    expect(activeNav("/stock", nav)).toEqual({ main: "/stock", more: null });
    expect(activeNav("/stock/adjust", nav)).toEqual({
      main: null,
      more: "/stock/adjust",
    });
    expect(activeNav("/stock/import", nav).more).toBe("/stock/import");
    expect(activeNav("/products/import", nav).more).toBe("/stock/import");
    expect(activeNav("/admin/settings", nav).more).toBe("/admin/settings");
    expect(activeNav("/admin/billing", nav).more).toBe("/admin/billing");
    expect(activeNav("/admin/billing/invoices/abc", nav).more).toBe(
      "/admin/billing",
    );
    expect(activeNav("/admin/audit", nav).more).toBe("/admin/audit");
    expect(activeNav("/serials", nav).more).toBe("/serials");
  });

  it("no item for the dashboard, the scan page or an unknown path", () => {
    expect(activeNav("/dashboard", nav)).toEqual({ main: null, more: null });
    expect(activeNav("/scan", nav)).toEqual({ main: null, more: null });
    expect(activeNav("/nothing", nav)).toEqual({ main: null, more: null });
  });
});

describe("parseFeatures", () => {
  it("reads the answer of app_features()", () => {
    expect(
      parseFeatures({
        lots: false,
        serials: true,
        invoice_receiving: false,
        portal: true,
      }),
    ).toEqual({
      lots: false,
      serials: true,
      invoiceReceiving: false,
      portal: true,
    });
  });

  it("counts anything unreadable as on (the database enforces the switches anyway)", () => {
    expect(parseFeatures(null)).toEqual(ALL_FEATURES_ON);
    expect(parseFeatures({ lots: "no" })).toEqual(ALL_FEATURES_ON);
    expect(parseFeatures("x")).toEqual(ALL_FEATURES_ON);
  });
});
