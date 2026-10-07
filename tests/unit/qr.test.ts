import { describe, expect, it } from "vitest";

import { cleanScan, parseScan } from "@/lib/qr";

describe("parseScan", () => {
  it("recognises product, location, order and serial codes", () => {
    expect(parseScan("P-ABCD1234")).toEqual({
      kind: "product",
      code: "P-ABCD1234",
    });
    expect(parseScan("L-0123456Z")).toEqual({
      kind: "location",
      code: "L-0123456Z",
    });
    expect(parseScan("O-7MNPQRST")).toEqual({
      kind: "order",
      code: "O-7MNPQRST",
    });
    expect(parseScan("S-VWXYZ012")).toEqual({
      kind: "serial",
      code: "S-VWXYZ012",
    });
  });

  it("trims whitespace and uppercases", () => {
    expect(parseScan("  p-abcd1234  ")).toEqual({
      kind: "product",
      code: "P-ABCD1234",
    });
  });

  it("strips scanner suffixes and control characters", () => {
    expect(parseScan("P-ABCD1234\r\n")).toEqual({
      kind: "product",
      code: "P-ABCD1234",
    });
    expect(parseScan("\tL-0123456Z\r")).toEqual({
      kind: "location",
      code: "L-0123456Z",
    });
    expect(parseScan("P-ABCD\u00001234")).toEqual({
      kind: "product",
      code: "P-ABCD1234",
    });
  });

  it("rejects the wrong length", () => {
    expect(parseScan("P-ABCD123")).toEqual({ kind: "unknown" });
    expect(parseScan("P-ABCD12345")).toEqual({ kind: "unknown" });
    expect(parseScan("P-")).toEqual({ kind: "unknown" });
  });

  it.each(["I", "L", "O", "U"])(
    "rejects the forbidden letter %s in the body",
    (letter) => {
      expect(parseScan(`P-ABCD123${letter}`)).toEqual({ kind: "unknown" });
      expect(parseScan(`P-${letter}BCD1234`)).toEqual({ kind: "unknown" });
      expect(parseScan(`S-ABC${letter}1234`)).toEqual({ kind: "unknown" });
    },
  );

  it("rejects unknown prefixes and inner whitespace", () => {
    expect(parseScan("X-ABCD1234")).toEqual({ kind: "unknown" });
    expect(parseScan("P-ABCD 1234")).toEqual({ kind: "unknown" });
    expect(parseScan("PABCD12345")).toEqual({ kind: "unknown" });
  });

  it("treats 8 to 14 digits as a barcode", () => {
    expect(parseScan("12345678")).toEqual({
      kind: "barcode",
      value: "12345678",
    });
    expect(parseScan("4006381333931\r\n")).toEqual({
      kind: "barcode",
      value: "4006381333931",
    });
    expect(parseScan("12345678901234")).toEqual({
      kind: "barcode",
      value: "12345678901234",
    });
    expect(parseScan("1234567")).toEqual({ kind: "unknown" });
    expect(parseScan("123456789012345")).toEqual({ kind: "unknown" });
  });

  it("returns unknown for empty input and arbitrary text", () => {
    expect(parseScan("")).toEqual({ kind: "unknown" });
    expect(parseScan("   \r\n")).toEqual({ kind: "unknown" });
    expect(parseScan("hello world")).toEqual({ kind: "unknown" });
    expect(parseScan("<script>alert(1)</script>")).toEqual({ kind: "unknown" });
  });
});

describe("cleanScan", () => {
  it("removes control characters, trims and uppercases", () => {
    expect(cleanScan(" ab\u0007c\r\n")).toBe("ABC");
  });
});
