import { describe, expect, it } from "vitest";

import {
  isCountStatus,
  parseScope,
  scopeLabel,
} from "@/features/counts/labels";
import {
  approveCountSchema,
  cancelCountSchema,
  countLineSchema,
  createCountSchema,
  splitCodes,
} from "@/features/counts/schemas";
import { toActionError } from "@/lib/errors";

const KEY = "0b8f2b0e-8f5e-4f8e-9d7b-4f6d1a3c2b10";
const WAREHOUSE = "6f1c3c0a-1b8f-4f7e-8f55-3d2a5c9e7a11";
const CUSTOMER = "2c7d9f00-5d31-4a5c-9a7e-0e6f9d1b3c22";

describe("splitCodes", () => {
  it("splits on lines, commas, semicolons and spaces, and removes duplicates", () => {
    expect(splitCodes("A-01, A-02\nA-03;A-01  A-04")).toEqual([
      "A-01",
      "A-02",
      "A-03",
      "A-04",
    ]);
  });

  it("returns nothing for blank text", () => {
    expect(splitCodes("  \n , ; ")).toEqual([]);
  });
});

describe("count scope", () => {
  it("reads the scope json of a count", () => {
    expect(parseScope({ type: "all" })).toEqual({ type: "all" });
    expect(
      parseScope({ type: "locations", location_ids: ["a", "b", 3] }),
    ).toEqual({ type: "locations", locationIds: ["a", "b"] });
    expect(parseScope({ type: "products", product_ids: ["p"] })).toEqual({
      type: "products",
      productIds: ["p"],
    });
  });

  it("falls back to the whole warehouse for anything unexpected", () => {
    expect(parseScope(null)).toEqual({ type: "all" });
    expect(parseScope("x")).toEqual({ type: "all" });
    expect(parseScope({ type: "bogus" })).toEqual({ type: "all" });
  });

  it("describes the scope in Thai", () => {
    expect(scopeLabel({ type: "all" })).toBe("ทั้งคลัง");
    expect(scopeLabel({ type: "locations", locationIds: ["a", "b"] })).toBe(
      "เฉพาะตำแหน่ง (2 ตำแหน่ง)",
    );
    expect(scopeLabel({ type: "products", productIds: ["a"] })).toBe(
      "เฉพาะสินค้า (1 รายการ)",
    );
  });

  it("knows the statuses", () => {
    expect(isCountStatus("submitted")).toBe(true);
    expect(isCountStatus("done")).toBe(false);
  });
});

describe("createCountSchema", () => {
  const base = { warehouseId: WAREHOUSE, idempotencyKey: KEY };

  it("accepts a whole-warehouse count and defaults to the blind switch off when unticked", () => {
    const parsed = createCountSchema.safeParse({
      ...base,
      scopeType: "all",
      blind: "on",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.blind).toBe(true);
    const unticked = createCountSchema.safeParse({ ...base, scopeType: "all" });
    expect(unticked.success && unticked.data.blind).toBe(false);
  });

  it("needs location codes for a location count", () => {
    const parsed = createCountSchema.safeParse({
      ...base,
      scopeType: "locations",
      locationCodes: "  ",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual(["locationCodes"]);
    }
  });

  it("needs a customer and SKUs for a product count", () => {
    const parsed = createCountSchema.safeParse({
      ...base,
      scopeType: "products",
      skus: "",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path[0]).sort()).toEqual([
        "customerId",
        "skus",
      ]);
    }
    expect(
      createCountSchema.safeParse({
        ...base,
        scopeType: "products",
        customerId: CUSTOMER,
        skus: "A-1\nA-2",
      }).success,
    ).toBe(true);
  });

  it("limits a list to 500 codes", () => {
    const many = Array.from({ length: 501 }, (_, index) => `L${index}`).join(
      ",",
    );
    expect(
      createCountSchema.safeParse({
        ...base,
        scopeType: "locations",
        locationCodes: many,
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown scope type", () => {
    expect(
      createCountSchema.safeParse({ ...base, scopeType: "bogus" }).success,
    ).toBe(false);
  });
});

describe("count line, approve and cancel schemas", () => {
  it("accepts 0 as a counted quantity but not a negative or fractional one", () => {
    const line = {
      countId: KEY,
      productId: KEY,
      locationId: KEY,
      idempotencyKey: KEY,
    };
    expect(countLineSchema.safeParse({ ...line, countedQty: 0 }).success).toBe(
      true,
    );
    expect(countLineSchema.safeParse({ ...line, countedQty: -1 }).success).toBe(
      false,
    );
    expect(
      countLineSchema.safeParse({ ...line, countedQty: 1.5 }).success,
    ).toBe(false);
    expect(
      countLineSchema.safeParse({ ...line, countedQty: 1_000_001 }).success,
    ).toBe(false);
    expect(
      countLineSchema.safeParse({ ...line, countedQty: "5" }).success,
    ).toBe(false);
  });

  it("never takes a system quantity or an actor from the browser", () => {
    const parsed = countLineSchema.safeParse({
      countId: KEY,
      productId: KEY,
      locationId: KEY,
      countedQty: 3,
      idempotencyKey: KEY,
      systemQty: 99,
      actorId: KEY,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(Object.keys(parsed.data)).not.toContain("systemQty");
      expect(Object.keys(parsed.data)).not.toContain("actorId");
    }
  });

  it("needs a reason of at least 5 characters to cancel", () => {
    expect(
      cancelCountSchema.safeParse({
        countId: KEY,
        reason: "สั้น",
        idempotencyKey: KEY,
      }).success,
    ).toBe(false);
    expect(
      cancelCountSchema.safeParse({
        countId: KEY,
        reason: "นับผิดตำแหน่ง",
        idempotencyKey: KEY,
      }).success,
    ).toBe(true);
    expect(
      approveCountSchema.safeParse({ countId: "x", idempotencyKey: KEY })
        .success,
    ).toBe(false);
  });
});

describe("count error details", () => {
  it("lists the lines of a COUNT_CONFLICT, at most five", () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      sku: `SKU-${index + 1}`,
      location: "A-01",
      lot_no: index === 0 ? "L1" : null,
      on_hand: 2,
      delta: -3,
    }));
    const error = toActionError({
      message: "COUNT_CONFLICT",
      details: JSON.stringify(rows),
    });
    expect(error.code).toBe("COUNT_CONFLICT");
    expect(error.detail).toContain(
      "SKU-1 ล็อต L1 @ A-01: ตอนนี้มี 2 ต้องปรับ -3",
    );
    expect(error.detail).toContain("SKU-5");
    expect(error.detail).not.toContain("SKU-6");
    expect(error.detail).toContain("และอีก 2 รายการ");
  });

  it("drops a malformed COUNT_CONFLICT detail", () => {
    expect(
      toActionError({ message: "COUNT_CONFLICT", details: "{oops" }).detail,
    ).toBeUndefined();
  });

  it("shows the blocking count of COUNT_ALREADY_OPEN and the number of UNCOUNTED_LINES", () => {
    expect(
      toActionError({
        message: "COUNT_ALREADY_OPEN",
        details: "SC-20261012-0001: A-01, A-02",
      }).detail,
    ).toBe("SC-20261012-0001: A-01, A-02");
    expect(
      toActionError({ message: "UNCOUNTED_LINES", details: "3" }).detail,
    ).toBe("3");
  });
});
