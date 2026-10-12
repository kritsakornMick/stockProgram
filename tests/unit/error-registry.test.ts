import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ERROR_MESSAGES, toActionError } from "@/lib/errors";

// docs/STANDARDS.md §5.11: every code a database function raises is registered with a Thai
// message. This reads the migrations, so a new code without a message fails here.
describe("error registry", () => {
  const migrationsDir = path.resolve("supabase", "migrations");
  const codes = new Set<string>();
  for (const file of readdirSync(migrationsDir)) {
    if (!file.endsWith(".sql")) continue;
    const sql = readFileSync(path.join(migrationsDir, file), "utf8");
    for (const match of sql.matchAll(/raise_error\(\s*'([A-Z][A-Z_]+)'/g)) {
      codes.add(match[1] as string);
    }
  }

  it("finds the codes used by the migrations", () => {
    expect(codes.size).toBeGreaterThan(40);
  });

  it.each([...codes].sort())("registers %s", (code) => {
    expect(Object.hasOwn(ERROR_MESSAGES, code)).toBe(true);
  });
});

describe("stock error details", () => {
  it("formats INSUFFICIENT_STOCK as requested and available", () => {
    const error = toActionError({
      message: "INSUFFICIENT_STOCK",
      details: JSON.stringify({ requested: 7, on_hand: 6, product_id: "x" }),
    });
    expect(error.code).toBe("INSUFFICIENT_STOCK");
    expect(error.detail).toBe("ต้องการ 7 คงเหลือ 6");
  });

  it("drops a malformed INSUFFICIENT_STOCK detail", () => {
    const error = toActionError({
      message: "INSUFFICIENT_STOCK",
      details: "not json",
    });
    expect(error.detail).toBeUndefined();
  });

  it("keeps a row-numbered detail for any code, and nothing else", () => {
    expect(
      toActionError({ message: "LOT_REQUIRED", details: "row 12: 90010001" })
        .detail,
    ).toBe("row 12: 90010001");
    expect(
      toActionError({ message: "RECEIPT_CLOSED", details: "GR-20261008-0001" })
        .detail,
    ).toBeUndefined();
  });

  it("shows the SKU of PRODUCT_NOT_FOUND", () => {
    expect(
      toActionError({ message: "PRODUCT_NOT_FOUND", details: "row 3: ABC" })
        .detail,
    ).toBe("row 3: ABC");
  });
});

describe("order error details", () => {
  it("lists the products that are short, at most five", () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      sku: `SKU-${index + 1}`,
      requested: 5,
      available: 2,
    }));
    const error = toActionError({
      message: "INSUFFICIENT_AVAILABLE",
      details: JSON.stringify(rows),
    });
    expect(error.code).toBe("INSUFFICIENT_AVAILABLE");
    expect(error.detail).toContain("SKU-1: ต้องการ 5 พร้อมขาย 2");
    expect(error.detail).toContain("SKU-5");
    expect(error.detail).not.toContain("SKU-6");
    expect(error.detail).toContain("และอีก 2 รายการ");
  });

  it("drops a malformed INSUFFICIENT_AVAILABLE detail", () => {
    expect(
      toActionError({ message: "INSUFFICIENT_AVAILABLE", details: "nope" })
        .detail,
    ).toBeUndefined();
  });

  it("shows the quantities of an over-return and the SKUs of a missing pick", () => {
    expect(
      toActionError({ message: "PICK_INCOMPLETE", details: "SKU-9 3" }).detail,
    ).toBe("SKU-9 3");
    expect(
      toActionError({
        message: "RETURN_EXCEEDS_SHIPPED",
        details: "A shipped 6",
      }).detail,
    ).toBe("A shipped 6");
  });
});
