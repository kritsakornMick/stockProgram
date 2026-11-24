import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// The portal list looks for product photos; these tests run without R2 (photos off), and the module
// that reads the R2 settings is not loaded.
vi.mock("@/lib/r2", () => ({
  photosEnabled: () => false,
  presignImage: () => Promise.resolve(null),
}));

import { loadPortalData } from "@/features/portal/queries";
import { PORTAL_TABS, type PortalParams } from "@/features/portal/types";
import type { Database } from "@/types/database";

// Owner decision 2026-10-14: customers never see money. Even if a database function returned money
// fields by mistake, the data the portal passes to the screen must not carry them.

const SENTINEL = 424242.42;

const KPI_ROW = {
  total_ea_on_hand: 10,
  skus_with_stock: 2,
  lots_near_bbd: 1,
  expired_lots: 0,
  received_week_ea: 5,
  issued_week_ea: 3,
  open_documents: 1,
  orders_in_progress: 4,
  shipped_week: 6,
  stock_value_thb: SENTINEL,
  lots_without_cost: SENTINEL,
  sales_month_thb: SENTINEL,
  gross_profit_month_thb: SENTINEL,
};

const STOCK_ROW = {
  sort_key: "k",
  material_code: "SKU-1",
  material_description: "Dog food",
  lot_no: "L-1",
  bbd: "2026-12-31",
  days_left: 78,
  qty_ea: 120,
  qty_damaged_ea: 3,
  pack_display: "5 CS",
  unit_cost: SENTINEL,
  value_thb: SENTINEL,
};

const SHIPMENT_ROW = {
  sort_key: "k",
  issue_no: "GI-1",
  created_at: "2026-10-01T03:00:00Z",
  recipient_name: "Somchai",
  recipient_address: "1 Main Rd",
  recipient_postcode: "10110",
  carrier: "FLASH",
  carrier_tracking_no: "TH123456",
  delivery_status: "shipped",
  delivered_at: null,
  items: [{ sku: "SKU-1", name: "Dog food", qty_ea: 7 }],
  unit_cost: SENTINEL,
  value_thb: SENTINEL,
};

const MOVEMENT_ROW = {
  doc_type: "receive",
  movement_date: "2026-10-01",
  material_code: "SKU-1",
  material_description: "Dog food",
  bbd: null,
  qty_ea: -7,
  activity: null,
  received_date: null,
  invoice_no: "INV-1",
  delivered_date: null,
  delivery_doc_no: null,
  doc_no: "GI-1",
  location_code: null,
  actor_name: null,
  unit_cost: SENTINEL,
  value_thb: SENTINEL,
};

function client(): SupabaseClient<Database> {
  const answer = (name: string) => {
    if (name === "portal_kpis") return { data: [KPI_ROW], error: null };
    if (name === "portal_stock") return { data: [STOCK_ROW], error: null };
    if (name === "portal_shipments")
      return { data: [SHIPMENT_ROW], error: null };
    return { data: [MOVEMENT_ROW], error: null };
  };
  return {
    rpc: (name: string) => {
      const result = answer(name);
      return Object.assign(Promise.resolve(result), {
        range: () => Promise.resolve(result),
      });
    },
  } as unknown as SupabaseClient<Database>;
}

function paramsOf(tab: PortalParams["tab"]): PortalParams {
  return {
    tab,
    q: "",
    from: "2026-10-01",
    to: "2026-10-08",
  };
}

describe("loadPortalData", () => {
  it("has no sales and no value tab", () => {
    expect([...PORTAL_TABS]).toEqual(["stock", "received", "shipments"]);
  });

  it.each(PORTAL_TABS)(
    "passes no money to the screen on the %s tab",
    async (tab) => {
      const loaded = await loadPortalData(client(), paramsOf(tab));
      expect(loaded.ok).toBe(true);
      const json = JSON.stringify(loaded.ok ? loaded.data : null);
      expect(json).not.toContain(String(SENTINEL));
      expect(json).not.toMatch(/cost|value|sales|profit|revenue|price|thb/i);
    },
  );

  it("keeps only the receipts on the received tab", async () => {
    const loaded = await loadPortalData(client(), paramsOf("received"));
    if (!loaded.ok) throw new Error("expected data");
    expect(loaded.data.received).toHaveLength(1);
    expect(loaded.data.received[0]).toMatchObject({ materialCode: "SKU-1" });
  });

  it("reads a shipment with its items and tracking number", async () => {
    const loaded = await loadPortalData(client(), paramsOf("shipments"));
    if (!loaded.ok) throw new Error("expected data");
    expect(loaded.data.shipments[0]).toMatchObject({
      issueNo: "GI-1",
      carrier: "FLASH",
      carrierTrackingNo: "TH123456",
      status: "shipped",
      items: [{ sku: "SKU-1", name: "Dog food", qtyEa: 7 }],
    });
  });

  it("keeps the quantities and the two order numbers", async () => {
    const loaded = await loadPortalData(client(), paramsOf("stock"));
    if (!loaded.ok) throw new Error("expected data");
    expect(loaded.data.kpis).toEqual({
      totalEaOnHand: 10,
      skusWithStock: 2,
      lotsNearBbd: 1,
      expiredLots: 0,
      receivedWeekEa: 5,
      issuedWeekEa: 3,
      openDocuments: 1,
      ordersInProgress: 4,
      shippedWeek: 6,
    });
    expect(loaded.data.stock[0]).toMatchObject({
      materialCode: "SKU-1",
      qtyEa: 120,
      qtyDamagedEa: 3,
      packDisplay: "5 CS",
    });
  });
});
