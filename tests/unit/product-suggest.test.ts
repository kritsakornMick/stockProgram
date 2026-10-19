import { describe, expect, it } from "vitest";

import {
  SUGGEST_LIMIT,
  likePatterns,
  matchRank,
  rankProducts,
} from "@/features/stock/product-suggest";

function product(
  sku: string,
  name: string,
  barcode: string | null = null,
  isActive = true,
) {
  return { sku, name, barcode, isActive };
}

describe("matchRank", () => {
  it("ranks exact SKU and barcode first, then prefix, then contains", () => {
    expect(matchRank(product("CAT-1", "x"), "cat-1")).toBe(0);
    expect(matchRank(product("A", "x", "8850001"), "8850001")).toBe(0);
    expect(matchRank(product("CAT-10", "x"), "cat-1")).toBe(1);
    expect(matchRank(product("A", "x", "88500019"), "8850001")).toBe(1);
    expect(matchRank(product("A", "Cat food"), "cat")).toBe(2);
    expect(matchRank(product("X-CAT", "x"), "cat")).toBe(3);
    expect(matchRank(product("A", "Dry cat food"), "cat")).toBe(4);
    expect(matchRank(product("A", "Dog food"), "cat")).toBeNull();
  });

  it("ignores case and surrounding spaces, and matches Thai text", () => {
    expect(matchRank(product("ABC", "x"), "  abc ")).toBe(0);
    expect(matchRank(product("A", "อาหารแมวเปียก"), "แมว")).toBe(4);
    expect(matchRank(product("A", "อาหารแมวเปียก"), "อาหาร")).toBe(2);
  });

  it("never matches an inactive product", () => {
    expect(matchRank(product("ABC", "x", null, false), "abc")).toBeNull();
  });

  it("does not treat a missing barcode as a match", () => {
    expect(matchRank(product("A", "x", null), "0")).toBeNull();
  });
});

describe("rankProducts", () => {
  const items = [
    product("Z-CAT", "ปลอกคอ"),
    product("CAT-10", "อาหารแมว 10"),
    product("CAT", "อาหารแมว"),
    product("B1", "Cat toy"),
    product("OLD-CAT", "ของเก่า", null, false),
    product("DOG", "Dog food"),
  ];

  it("puts the exact SKU first, then prefix, then name prefix, then contains", () => {
    expect(rankProducts(items, "cat").map((i) => i.sku)).toEqual([
      "CAT",
      "CAT-10",
      "B1",
      "Z-CAT",
    ]);
  });

  it("excludes inactive products", () => {
    expect(rankProducts(items, "old")).toEqual([]);
  });

  it("breaks ties by SKU and keeps at most `limit` rows", () => {
    const many = Array.from({ length: 20 }, (_, n) =>
      product(`P-${String(20 - n).padStart(2, "0")}`, "same"),
    );
    const top = rankProducts(many, "p-");
    expect(top).toHaveLength(SUGGEST_LIMIT);
    expect(top[0]?.sku).toBe("P-01");
    expect(rankProducts(many, "p-", 3).map((i) => i.sku)).toEqual([
      "P-01",
      "P-02",
      "P-03",
    ]);
  });

  it("lists every active product by SKU for an empty term", () => {
    expect(rankProducts(items, "  ", 10).map((i) => i.sku)).toEqual([
      "B1",
      "CAT",
      "CAT-10",
      "DOG",
      "Z-CAT",
    ]);
  });

  it("finds a product by its barcode", () => {
    const withCode = [product("A", "one", "8851234567890"), ...items];
    expect(rankProducts(withCode, "8851234567890")[0]?.sku).toBe("A");
  });
});

describe("likePatterns", () => {
  it("escapes LIKE wildcards and builds the three patterns", () => {
    expect(likePatterns("50%_x")).toEqual({
      exact: "50\\%\\_x",
      prefix: "50\\%\\_x%",
      contains: "%50\\%\\_x%",
    });
  });

  it("is null for a blank term and caps the length", () => {
    expect(likePatterns("   ")).toBeNull();
    expect(likePatterns("a".repeat(500))?.exact.length).toBe(100);
  });
});
