import { describe, expect, it } from "vitest";

import { formatDate, formatDateTime, formatNumber } from "@/lib/dates";

describe("dates", () => {
  it("shows timestamps in Bangkok time", () => {
    // 2026-10-06T18:30:00Z is 01:30 on 7 Oct in Bangkok (UTC+7).
    expect(formatDateTime("2026-10-06T18:30:00Z")).toContain("01:30");
    expect(formatDateTime("2026-10-06T18:30:00Z")).toContain("7");
  });

  it("formats a calendar date without shifting the day", () => {
    expect(formatDate("2027-01-01")).toContain("1");
    expect(formatDate("2027-01-31")).toContain("31");
  });

  it("returns a dash for missing or invalid values", () => {
    expect(formatDateTime(null)).toBe("-");
    expect(formatDateTime("not a date")).toBe("-");
    expect(formatDate(undefined)).toBe("-");
    expect(formatDate("31/01/2027")).toBe("-");
  });

  it("uses Thai thousand separators", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
  });
});
