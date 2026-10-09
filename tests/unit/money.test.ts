import { describe, expect, it } from "vitest";

import {
  costPerBase,
  isFreePrice,
  isValidPriceText,
  pricePerBase,
  describeCostPerBase,
  formatThb,
  formatThbCompact,
  formatUnitCost,
  isValidCostText,
  sumAmounts,
} from "@/lib/money";

describe("formatThb", () => {
  it("shows the baht sign, thousands separators and 2 decimals", () => {
    expect(formatThb(1234.56)).toBe("฿1,234.56");
    expect(formatThb("1440")).toBe("฿1,440.00");
    expect(formatThb(0)).toBe("฿0.00");
    expect(formatThb(1234567.8)).toBe("฿1,234,567.80");
  });

  it("shows negative amounts (goods out) with the sign", () => {
    expect(formatThb(-345)).toBe("-฿345.00");
  });

  it("shows a dash for an unknown amount", () => {
    expect(formatThb(null)).toBe("-");
    expect(formatThb(undefined)).toBe("-");
    expect(formatThb("")).toBe("-");
    expect(formatThb("abc")).toBe("-");
  });
});

describe("formatUnitCost", () => {
  it("keeps 2 to 4 decimals", () => {
    expect(formatUnitCost("20")).toBe("20.00");
    expect(formatUnitCost("4.1667")).toBe("4.1667");
    expect(formatUnitCost(12.5)).toBe("12.50");
    expect(formatUnitCost(null)).toBe("-");
  });
});

describe("formatThbCompact", () => {
  it("is exact below a thousand baht", () => {
    expect(formatThbCompact(730)).toBe("฿730.00");
    expect(formatThbCompact(999.99)).toBe("฿999.99");
  });

  it("uses K, M and B above", () => {
    expect(formatThbCompact(85_500)).toBe("฿85.5K");
    expect(formatThbCompact(1_240_000)).toBe("฿1.24M");
    expect(formatThbCompact(1_240_000.5)).toBe("฿1.24M");
    expect(formatThbCompact(2_000_000)).toBe("฿2M");
    expect(formatThbCompact(3_450_000_000)).toBe("฿3.45B");
    expect(formatThbCompact(-1_240_000)).toBe("-฿1.24M");
  });

  it("rounds half up in the last shown digit", () => {
    expect(formatThbCompact(1_235_000)).toBe("฿1.24M");
    expect(formatThbCompact(1_234_999)).toBe("฿1.23M");
  });

  it("shows a dash for an unknown amount", () => {
    expect(formatThbCompact(null)).toBe("-");
  });
});

describe("costPerBase (a cost per CS shown per EA)", () => {
  it("divides exactly", () => {
    expect(costPerBase("480", 24)).toBe("20.0000");
    expect(costPerBase("480.5", 24)).toBe("20.0208");
    expect(costPerBase("20", 1)).toBe("20.0000");
    expect(costPerBase("0", 24)).toBe("0.0000");
  });

  it("rounds half up to 4 decimals", () => {
    expect(costPerBase("100", 24)).toBe("4.1667");
    expect(costPerBase("0.0001", 2)).toBe("0.0001");
    expect(costPerBase("0.0001", 3)).toBe("0.0000");
  });

  it("is null for a bad cost or pack size", () => {
    expect(costPerBase("-5", 24)).toBeNull();
    expect(costPerBase("1.23456", 24)).toBeNull();
    expect(costPerBase("abc", 24)).toBeNull();
    expect(costPerBase("", 24)).toBeNull();
    expect(costPerBase("10", 0)).toBeNull();
  });

  it("describes it for the form", () => {
    expect(describeCostPerBase("480", 24, "EA")).toBe("= 20.00 บาท/EA");
    expect(describeCostPerBase("100", 24, "EA")).toBe("= 4.1667 บาท/EA");
    expect(describeCostPerBase("x", 24, "EA")).toBeNull();
  });
});

describe("isValidCostText", () => {
  it("accepts up to 4 decimals and 10 integer digits", () => {
    expect(isValidCostText("20")).toBe(true);
    expect(isValidCostText("0.0001")).toBe(true);
    expect(isValidCostText(" 12.5 ")).toBe(true);
    expect(isValidCostText("1234567890.1234")).toBe(true);
  });

  it("rejects the rest", () => {
    expect(isValidCostText("")).toBe(false);
    expect(isValidCostText("-1")).toBe(false);
    expect(isValidCostText("1.23456")).toBe(false);
    expect(isValidCostText("12345678901")).toBe(false);
    expect(isValidCostText("1,5")).toBe(false);
    expect(isValidCostText("1e3")).toBe(false);
  });
});

describe("prices", () => {
  it("accepts up to 2 decimals, 0 included", () => {
    expect(isValidPriceText("0")).toBe(true);
    expect(isValidPriceText("29.5")).toBe(true);
    expect(isValidPriceText("29.55")).toBe(true);
    expect(isValidPriceText("29.555")).toBe(false);
    expect(isValidPriceText("-1")).toBe(false);
    expect(isValidPriceText("")).toBe(false);
  });

  it("knows a price of 0 (free goods: the badge is shown)", () => {
    expect(isFreePrice("0")).toBe(true);
    expect(isFreePrice("0.00")).toBe(true);
    expect(isFreePrice(0)).toBe(true);
    expect(isFreePrice("00")).toBe(true);
    expect(isFreePrice("0.01")).toBe(false);
    expect(isFreePrice("10")).toBe(false);
    expect(isFreePrice("")).toBe(false);
    expect(isFreePrice(null)).toBe(false);
    expect(isFreePrice("abc")).toBe(false);
  });

  it("converts a price per CS to a price per EA, rounded half up to 2 decimals", () => {
    expect(pricePerBase("480", 24)).toBe("20.00");
    expect(pricePerBase("100", 24)).toBe("4.17");
    expect(pricePerBase("0", 24)).toBe("0.00");
    expect(pricePerBase("0.05", 2)).toBe("0.03");
    expect(pricePerBase("-1", 24)).toBeNull();
    expect(pricePerBase("1.234", 24)).toBeNull();
    expect(pricePerBase("10", 0)).toBeNull();
  });
});

describe("sumAmounts", () => {
  it("adds amounts exactly, without float drift", () => {
    expect(sumAmounts([0.1, 0.2])).toEqual({ total: "0.30", unknown: 0 });
    expect(sumAmounts(["1440.00", 345.5, "0.05"])).toEqual({
      total: "1785.55",
      unknown: 0,
    });
  });

  it("skips unknown amounts and counts them", () => {
    expect(sumAmounts([100, null, "", undefined])).toEqual({
      total: "100.00",
      unknown: 3,
    });
  });

  it("has no total when nothing is known", () => {
    expect(sumAmounts([null, null])).toEqual({ total: null, unknown: 2 });
    expect(sumAmounts([])).toEqual({ total: null, unknown: 0 });
  });

  it("handles negative and small amounts", () => {
    expect(sumAmounts([-345, 0.05])).toEqual({ total: "-344.95", unknown: 0 });
    expect(sumAmounts([0.04, -0.04])).toEqual({ total: "0.00", unknown: 0 });
  });
});
