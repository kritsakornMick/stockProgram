import { describe, expect, it } from "vitest";

import {
  shipmentLineExtras,
  toShipmentDetailLines,
} from "@/features/shipments/detail";

type LineRow = Parameters<typeof toShipmentDetailLines>[0][number];

const SENTINEL = 424242.42;

function line(issueNo: string, sku: string, extra: object = {}): LineRow {
  return {
    sort_key: `${issueNo}|${sku}`,
    issue_no: issueNo,
    shipped_date: "2026-10-19",
    delivery_status: "shipped",
    delivered_at: "",
    carrier: "FLASH",
    carrier_tracking_no: "TH123",
    delivery_doc_no: "DO-1",
    recipient_name: "Somchai",
    recipient_phone: "0800000000",
    recipient_address: "1 Main Rd",
    recipient_postcode: "10110",
    activity_ref: "Pet Expo",
    sku,
    product_name: "Dog food",
    product_description: "Salmon 400 g",
    lot_no: "L-1",
    expiry_date: "2027-01-31",
    received_date: "2026-10-01",
    qty_ea: 4,
    proof_count: 0,
    note: "fragile",
    ...extra,
  } as LineRow;
}

describe("toShipmentDetailLines", () => {
  it("keeps only the lines of exactly this shipment number", () => {
    const rows = [
      line("GI-20261019-0001", "SKU-1"),
      line("GI-20261019-00010", "SKU-2"),
      line("GI-20261019-0001", "SKU-3"),
    ];
    expect(
      toShipmentDetailLines(rows, "GI-20261019-0001").map((row) => row.sku),
    ).toEqual(["SKU-1", "SKU-3"]);
  });

  // Owner decision 2026-10-14: customers never see money. Even if the function returned a money
  // field by mistake, the shipment page would not carry it.
  it("passes on only the product, lot, BBD and quantity", () => {
    const [mapped] = toShipmentDetailLines(
      [line("GI-1", "SKU-1", { unit_cost: SENTINEL, value_thb: SENTINEL })],
      "GI-1",
    );
    expect(Object.keys(mapped ?? {}).sort()).toEqual(
      [
        "description",
        "expiryDate",
        "key",
        "lotNo",
        "name",
        "qtyEa",
        "sku",
      ].sort(),
    );
    expect(JSON.stringify(mapped)).not.toContain(String(SENTINEL));
  });

  it("reads the note and the delivery document of the shipment itself", () => {
    expect(
      shipmentLineExtras(
        [line("GI-10", "SKU-1", { note: "other" }), line("GI-1", "SKU-1")],
        "GI-1",
      ),
    ).toEqual({ note: "fragile", deliveryDocNo: "DO-1" });
    expect(shipmentLineExtras([], "GI-1")).toEqual({
      note: null,
      deliveryDocNo: null,
    });
  });
});
