import { describe, expect, it } from "vitest";

import { bahtText } from "@/lib/baht-text";

describe("bahtText", () => {
  it.each([
    [0, "ศูนย์บาทถ้วน"],
    [1, "หนึ่งบาทถ้วน"],
    [2, "สองบาทถ้วน"],
    [10, "สิบบาทถ้วน"],
    [11, "สิบเอ็ดบาทถ้วน"],
    [12, "สิบสองบาทถ้วน"],
    [20, "ยี่สิบบาทถ้วน"],
    [21, "ยี่สิบเอ็ดบาทถ้วน"],
    [22, "ยี่สิบสองบาทถ้วน"],
    [30, "สามสิบบาทถ้วน"],
    [31, "สามสิบเอ็ดบาทถ้วน"],
    [100, "หนึ่งร้อยบาทถ้วน"],
    [101, "หนึ่งร้อยเอ็ดบาทถ้วน"],
    [110, "หนึ่งร้อยสิบบาทถ้วน"],
    [111, "หนึ่งร้อยสิบเอ็ดบาทถ้วน"],
    [121, "หนึ่งร้อยยี่สิบเอ็ดบาทถ้วน"],
    [1000, "หนึ่งพันบาทถ้วน"],
    [1001, "หนึ่งพันเอ็ดบาทถ้วน"],
    [10000, "หนึ่งหมื่นบาทถ้วน"],
    [100000, "หนึ่งแสนบาทถ้วน"],
    [999999, "เก้าแสนเก้าหมื่นเก้าพันเก้าร้อยเก้าสิบเก้าบาทถ้วน"],
    [1_000_000, "หนึ่งล้านบาทถ้วน"],
    [1_000_001, "หนึ่งล้านเอ็ดบาทถ้วน"],
    [1_000_100, "หนึ่งล้านหนึ่งร้อยบาทถ้วน"],
    [10_000_000, "สิบล้านบาทถ้วน"],
    [21_000_001, "ยี่สิบเอ็ดล้านเอ็ดบาทถ้วน"],
    [1_234_567, "หนึ่งล้านสองแสนสามหมื่นสี่พันห้าร้อยหกสิบเจ็ดบาทถ้วน"],
    [2_000_000_000, "สองพันล้านบาทถ้วน"],
  ])("spells %s", (amount, words) => {
    expect(bahtText(amount)).toBe(words);
  });

  it("spells 1,234,567.89 with the satang", () => {
    expect(bahtText(1_234_567.89)).toBe(
      "หนึ่งล้านสองแสนสามหมื่นสี่พันห้าร้อยหกสิบเจ็ดบาทแปดสิบเก้าสตางค์",
    );
    expect(bahtText("1234567.89")).toBe(bahtText(1_234_567.89));
  });

  it("spells satang only and satang with units", () => {
    expect(bahtText("0.50")).toBe("ห้าสิบสตางค์");
    expect(bahtText("0.01")).toBe("หนึ่งสตางค์");
    expect(bahtText("0.21")).toBe("ยี่สิบเอ็ดสตางค์");
    expect(bahtText("1.01")).toBe("หนึ่งบาทหนึ่งสตางค์");
    expect(bahtText("5.25")).toBe("ห้าบาทยี่สิบห้าสตางค์");
    expect(bahtText("3999.5")).toBe("สามพันเก้าร้อยเก้าสิบเก้าบาทห้าสิบสตางค์");
  });

  it("rounds to whole satang, half away from zero", () => {
    expect(bahtText("10.995")).toBe("สิบเอ็ดบาทถ้วน");
    expect(bahtText("10.994")).toBe("สิบบาทเก้าสิบเก้าสตางค์");
    expect(bahtText("0.005")).toBe("หนึ่งสตางค์");
    expect(bahtText("0.004")).toBe("ศูนย์บาทถ้วน");
    expect(bahtText("0.0049999")).toBe("ศูนย์บาทถ้วน");
    expect(bahtText(0.005)).toBe("หนึ่งสตางค์");
    expect(bahtText(535)).toBe("ห้าร้อยสามสิบห้าบาทถ้วน");
    expect(bahtText("99.999")).toBe("หนึ่งร้อยบาทถ้วน");
  });

  it("handles a negative amount and the largest allowed amount", () => {
    expect(bahtText("-12.50")).toBe("ลบสิบสองบาทห้าสิบสตางค์");
    expect(bahtText("-0.001")).toBe("ศูนย์บาทถ้วน");
    expect(bahtText("999999999999.99")).toBe(
      "เก้าแสนเก้าหมื่นเก้าพันเก้าร้อยเก้าสิบเก้าล้านเก้าแสนเก้าหมื่นเก้าพันเก้าร้อยเก้าสิบเก้าบาทเก้าสิบเก้าสตางค์",
    );
  });

  it("refuses text that is not an amount and amounts that are too large", () => {
    expect(() => bahtText("abc")).toThrow(RangeError);
    expect(() => bahtText("1,234.00")).toThrow(RangeError);
    expect(() => bahtText("")).toThrow(RangeError);
    expect(() => bahtText(Number.NaN)).toThrow(RangeError);
    expect(() => bahtText(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => bahtText("1000000000000")).toThrow(RangeError);
  });
});
