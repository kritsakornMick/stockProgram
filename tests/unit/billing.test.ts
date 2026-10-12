import { describe, expect, it } from "vitest";

import {
  ACTIVITIES,
  activityLabel,
  isActivityKey,
  isValidRateText,
  lineAmount,
  monthKey,
  periodLabel,
  previewRateCard,
  sumMoney,
} from "@/lib/billing";

describe("rate text", () => {
  it("accepts up to 8 digits and 4 decimals", () => {
    for (const ok of ["0", "1", "1.5", "0.0125", "12345678.1234", "00.5"]) {
      expect(isValidRateText(ok)).toBe(true);
    }
    for (const bad of [
      "",
      "-1",
      "1.23456",
      "1e3",
      "abc",
      "123456789",
      "1,5",
      "1.",
    ]) {
      expect(isValidRateText(bad)).toBe(false);
    }
  });
});

describe("lineAmount", () => {
  it("multiplies a quantity by a price and rounds half up to 2 decimals", () => {
    expect(lineAmount(150, "2.00")).toBe("300.00");
    expect(lineAmount(10, "0.0125")).toBe("0.13");
    expect(lineAmount(10, "0.05")).toBe("0.50");
    expect(lineAmount(3, "25.5")).toBe("76.50");
    expect(lineAmount(0, "5")).toBe("0.00");
    expect(lineAmount(1, "0.004")).toBe("0.00");
    expect(lineAmount(1, "0.005")).toBe("0.01");
    expect(lineAmount(9406, "0.5")).toBe("4703.00");
  });

  it("is exact for large quantities where floats are not", () => {
    // 0.1 * 3 is 0.30000000000000004 as a float
    expect(lineAmount(3, "0.1")).toBe("0.30");
    expect(lineAmount(10_000_000, "0.3333")).toBe("3333000.00");
  });

  it("returns null for a bad quantity or price", () => {
    expect(lineAmount(-1, "1")).toBeNull();
    expect(lineAmount(1.5, "1")).toBeNull();
    expect(lineAmount(1, "x")).toBeNull();
    expect(lineAmount(1, "")).toBeNull();
  });
});

describe("sumMoney", () => {
  it("adds decimal text exactly", () => {
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(sumMoney(["100.00", "-30.50"])).toBe("69.50");
    expect(sumMoney([])).toBe("0.00");
    expect(sumMoney(["1234567.89", "0.11"])).toBe("1234568.00");
  });
});

describe("previewRateCard", () => {
  const rates = {
    storage_unit_day: "0.10",
    receive_unit: "1",
    issue_unit: "1",
    order_pick_pack: "15",
    order_extra_item: "3",
    return_unit: "5",
    monthly_minimum: "500",
  };

  it("prices a typical month with the typed rates", () => {
    const preview = previewRateCard(rates);
    const amounts = Object.fromEntries(
      preview.rows.map((row) => [row.key, row.amount]),
    );
    expect(amounts).toEqual({
      storage_unit_day: "300.00",
      receive_unit: "500.00",
      issue_unit: "200.00",
      order_pick_pack: "600.00",
      order_extra_item: "75.00",
      return_unit: "15.00",
    });
    expect(preview.topUp).toBe("0.00");
    expect(preview.subtotal).toBe("1690.00");
  });

  it("tops up to the monthly minimum", () => {
    const preview = previewRateCard({
      receive_unit: "0.50",
      monthly_minimum: "500",
    });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0]?.amount).toBe("250.00");
    expect(preview.topUp).toBe("250.00");
    expect(preview.subtotal).toBe("500.00");
  });

  it("ignores empty, zero and invalid rates", () => {
    const preview = previewRateCard({
      receive_unit: "",
      issue_unit: "0",
      return_unit: "abc",
      monthly_minimum: "x",
    });
    expect(preview.rows).toEqual([]);
    expect(preview.subtotal).toBe("0.00");
  });
});

describe("names", () => {
  it("knows every activity of the database", () => {
    expect(ACTIVITIES.map((activity) => activity.key).sort()).toEqual([
      "issue_unit",
      "monthly_minimum",
      "order_extra_item",
      "order_pick_pack",
      "receive_unit",
      "return_unit",
      "storage_unit_day",
    ]);
    expect(isActivityKey("receive_unit")).toBe(true);
    expect(isActivityKey("bogus")).toBe(false);
    expect(activityLabel("receive_unit")).toBe("ค่ารับสินค้าเข้า");
    expect(activityLabel("other")).toBe("other");
  });

  it("writes the period in the Buddhist era", () => {
    expect(periodLabel("2026-09-01")).toBe("กันยายน 2569");
    expect(periodLabel("2027-01-01")).toBe("มกราคม 2570");
    expect(periodLabel("bad")).toBe("bad");
    expect(monthKey("2026-09-01")).toBe("2026-09");
  });
});

describe("months", () => {
  it("finds the month before a date, across the new year", async () => {
    const { previousMonthKey } = await import("@/lib/billing");
    expect(previousMonthKey("2026-10-12")).toBe("2026-09");
    expect(previousMonthKey("2027-01-01")).toBe("2026-12");
    expect(previousMonthKey("2026-03-31")).toBe("2026-02");
    expect(previousMonthKey("junk")).toBe("");
  });

  it("knows when a month is over", async () => {
    const { isMonthClosed } = await import("@/lib/billing");
    expect(isMonthClosed("2026-09", "2026-10-01")).toBe(true);
    expect(isMonthClosed("2026-09-01", "2026-09-30")).toBe(false);
    expect(isMonthClosed("2026-10", "2026-10-12")).toBe(false);
    expect(isMonthClosed("2025-12", "2026-01-01")).toBe(true);
  });
});
