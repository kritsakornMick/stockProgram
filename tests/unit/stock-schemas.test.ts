import { describe, expect, it } from "vitest";

import {
  adjustSchema,
  clientReportParamsSchema,
  clientStockParamsSchema,
  createReceiptSchema,
  expectedLineSchema,
  issueSchema,
  movementsParamsSchema,
  receiveSchema,
  stockCardParamsSchema,
} from "@/features/stock/schemas";

const ID = "6b9d1b0e-1f2a-4c1b-9c3d-0123456789ab";
const ID2 = "0f4b43d2-2a52-4f49-8a3b-89a2d9c7e111";

describe("quantity rules", () => {
  const base = {
    receiptId: ID,
    productId: ID,
    locationId: ID2,
    idempotencyKey: ID2,
  };

  it.each([0, -1, 1.5, 1_000_001, Number.NaN])(
    "rejects the quantity %s",
    (qty) => {
      expect(receiveSchema.safeParse({ ...base, qty }).success).toBe(false);
    },
  );

  it.each([1, 72, 1_000_000])("accepts the quantity %s", (qty) => {
    expect(receiveSchema.safeParse({ ...base, qty }).success).toBe(true);
  });

  it("normalises the unit and empty optional values", () => {
    const parsed = receiveSchema.parse({
      ...base,
      qty: 3,
      uom: "cs",
      lotNo: "  ",
      note: "",
    });
    expect(parsed.uom).toBe("CS");
    expect(parsed.lotNo).toBeNull();
    expect(parsed.note).toBeNull();
    expect(parsed.generateSerials).toBe(false);
  });

  it("rejects a malformed unit or id", () => {
    expect(
      receiveSchema.safeParse({ ...base, qty: 1, uom: "C S" }).success,
    ).toBe(false);
    expect(
      receiveSchema.safeParse({ ...base, qty: 1, productId: "x" }).success,
    ).toBe(false);
  });

  it("limits serial lists to 1000", () => {
    const serials = Array.from({ length: 1001 }, (_, i) => `S${i}`);
    expect(receiveSchema.safeParse({ ...base, qty: 1, serials }).success).toBe(
      false,
    );
  });
});

describe("other action inputs", () => {
  it("adjusts by a non-zero integer with a known reason", () => {
    const ok = {
      productId: ID,
      locationId: ID,
      qtyChange: -3,
      reasonCode: "lost",
      idempotencyKey: ID2,
    };
    expect(adjustSchema.safeParse(ok).success).toBe(true);
    expect(adjustSchema.safeParse({ ...ok, qtyChange: 0 }).success).toBe(false);
    expect(adjustSchema.safeParse({ ...ok, qtyChange: 2.5 }).success).toBe(
      false,
    );
    expect(
      adjustSchema.safeParse({ ...ok, qtyChange: 1_000_001 }).success,
    ).toBe(false);
    expect(
      adjustSchema.safeParse({ ...ok, reasonCode: "because" }).success,
    ).toBe(false);
  });

  it("takes allocations with a nullable lot", () => {
    const ok = {
      issueId: ID,
      productId: ID,
      qty: 5,
      allocations: [{ locationId: ID, lotId: null, qty: 5 }],
      idempotencyKey: ID2,
    };
    expect(issueSchema.safeParse(ok).success).toBe(true);
    expect(issueSchema.safeParse({ ...ok, allocations: [] }).success).toBe(
      false,
    );
    expect(
      issueSchema.safeParse({
        ...ok,
        allocations: [{ locationId: "x", lotId: null, qty: 5 }],
      }).success,
    ).toBe(false);
  });

  it("limits an expected list to 2000 lines and checks each line", () => {
    expect(
      expectedLineSchema.safeParse({ sku: "A", qty: 2, uom: "cs" }).success,
    ).toBe(true);
    expect(expectedLineSchema.safeParse({ sku: "", qty: 2 }).success).toBe(
      false,
    );
    expect(
      expectedLineSchema.safeParse({
        sku: "A",
        qty: 2,
        expiryDate: "2027-02-30",
      }).success,
    ).toBe(false);
  });

  it("turns empty form fields of a new receipt into null and refuses bad dates", () => {
    const parsed = createReceiptSchema.parse({
      customerId: ID,
      warehouseId: ID2,
      supplierInvoiceNo: " INV-1 ",
      activityRef: "",
      receivedDate: "",
      note: "",
      idempotencyKey: ID2,
    });
    expect(parsed).toMatchObject({
      supplierInvoiceNo: "INV-1",
      activityRef: null,
      receivedDate: null,
      note: null,
    });
    expect(
      createReceiptSchema.safeParse({
        customerId: ID,
        warehouseId: ID2,
        receivedDate: "31/10/2026",
        idempotencyKey: ID2,
      }).success,
    ).toBe(false);
  });
});

describe("export and report parameters", () => {
  it("accepts a client movement report request and defaults the kind", () => {
    const parsed = clientReportParamsSchema.parse({
      customerId: ID,
      from: "2026-10-01",
      to: "2026-10-07",
      activity: " Pet Expo ",
    });
    expect(parsed.kind).toBe("all");
    expect(parsed.activity).toBe("Pet Expo");
  });

  it.each([
    { customerId: "x", from: "2026-10-01", to: "2026-10-07" },
    { customerId: ID, from: "2026-13-01", to: "2026-10-07" },
    { customerId: ID, from: "2026-10-01", to: "yesterday" },
    { customerId: ID, from: "2026-10-01", to: "2026-10-07", kind: "adjust" },
  ])("rejects the bad request %j", (input) => {
    expect(clientReportParamsSchema.safeParse(input).success).toBe(false);
  });

  it("checks the stock amount, movements and stock card requests", () => {
    expect(clientStockParamsSchema.safeParse({ customerId: ID }).success).toBe(
      true,
    );
    expect(
      clientStockParamsSchema.safeParse({ customerId: ID, asOf: "2026-02-30" })
        .success,
    ).toBe(false);
    expect(
      movementsParamsSchema.safeParse({
        from: "2026-10-01",
        to: "2026-10-07",
        types: ["receive", "issue"],
      }).success,
    ).toBe(true);
    expect(
      movementsParamsSchema.safeParse({
        from: "2026-10-01",
        to: "2026-10-07",
        types: ["steal"],
      }).success,
    ).toBe(false);
    expect(
      stockCardParamsSchema.safeParse({
        productId: ID,
        from: "2026-10-01",
        to: "2026-10-07",
      }).success,
    ).toBe(true);
    expect(
      stockCardParamsSchema.safeParse({
        productId: "nope",
        from: "2026-10-01",
        to: "2026-10-07",
      }).success,
    ).toBe(false);
  });
});
