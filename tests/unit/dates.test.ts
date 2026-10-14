import { describe, expect, it } from "vitest";

import {
  bangkokDay,
  formatBbd,
  formatDate,
  formatDateCe,
  formatDateTime,
  formatNumber,
  isBangkokToday,
} from "@/lib/dates";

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

describe("Christian-era dates (BBD and client reports)", () => {
  it("formats a calendar date as DD/MM/YYYY in the Christian era", () => {
    expect(formatBbd("2027-03-15")).toBe("15/03/2027");
    expect(formatDateCe("2026-12-31")).toBe("31/12/2026");
    expect(formatDateCe("2027-01-01T00:00:00Z")).toBe("01/01/2027");
  });

  it("never uses the Buddhist-era year", () => {
    expect(formatBbd("2027-03-15")).not.toContain("2570");
  });

  it("does not shift the day for a date near midnight", () => {
    expect(formatBbd("2026-10-31")).toBe("31/10/2026");
    expect(formatBbd("2026-11-01")).toBe("01/11/2026");
  });

  it("returns a dash for missing, malformed or impossible dates", () => {
    expect(formatBbd(null)).toBe("-");
    expect(formatBbd(undefined)).toBe("-");
    expect(formatBbd("")).toBe("-");
    expect(formatBbd("15/03/2027")).toBe("-");
    expect(formatDateCe("2027-02-30")).toBe("-");
  });
});

describe("Bangkok day", () => {
  it("counts the day in Bangkok time, not UTC", () => {
    // 17:30Z on 6 Oct is 00:30 on 7 Oct in Bangkok
    expect(bangkokDay("2026-10-06T17:30:00Z")).toBe("2026-10-07");
    expect(bangkokDay("2026-10-06T16:59:00Z")).toBe("2026-10-06");
    expect(bangkokDay(null)).toBeNull();
    expect(bangkokDay("not a date")).toBeNull();
  });

  it("knows whether a timestamp is from today in Bangkok", () => {
    const now = new Date("2026-10-06T18:00:00Z"); // 01:00 on 7 Oct in Bangkok
    expect(isBangkokToday("2026-10-06T17:10:00Z", now)).toBe(true);
    expect(isBangkokToday("2026-10-06T16:00:00Z", now)).toBe(false);
    expect(isBangkokToday(null, now)).toBe(false);
  });
});
