import { describe, expect, it } from "vitest";

import {
  MAX_SERIALS,
  addSerial,
  addSerialLines,
} from "@/features/stock/serial-list";

describe("addSerial", () => {
  it("adds a trimmed serial at the end", () => {
    expect(addSerial(["A1"], "  B2 \r\n")).toEqual({
      ok: true,
      serials: ["A1", "B2"],
    });
  });

  it("refuses a repeat (the second scan of the same serial)", () => {
    expect(addSerial(["A1", "B2"], "B2")).toEqual({
      ok: false,
      reason: "duplicate",
    });
  });

  it("keeps the case as scanned: the database compares exactly", () => {
    expect(addSerial(["abc"], "ABC")).toEqual({
      ok: true,
      serials: ["abc", "ABC"],
    });
  });

  it("refuses empty, too long and too many", () => {
    expect(addSerial([], "   ")).toEqual({ ok: false, reason: "empty" });
    expect(addSerial([], "x".repeat(101))).toEqual({
      ok: false,
      reason: "too_long",
    });
    const full = Array.from({ length: MAX_SERIALS }, (_, i) => `S${i}`);
    expect(addSerial(full, "NEW")).toEqual({ ok: false, reason: "full" });
  });
});

describe("addSerialLines", () => {
  it("adds one serial per line and reports the repeats", () => {
    expect(addSerialLines(["A1"], "A2\nA1\r\n\nA3\nA2")).toEqual({
      serials: ["A1", "A2", "A3"],
      duplicates: ["A1", "A2"],
    });
  });
});
