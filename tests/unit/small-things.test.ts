import { describe, expect, it, vi } from "vitest";

import {
  hashPassword,
  temporaryPassword,
  verifyPassword,
} from "../../db/password.mjs";
import { errorMessage, GENERAL_ERROR } from "@/lib/errors";
import { escapeCell } from "@/lib/excel";
import { newId } from "@/lib/new-id";
import { hrefWith, isUuid, rangeParams } from "@/lib/params";

describe("passwords", () => {
  it("accepts only the right one, and never stores it readable", async () => {
    const stored = await hashPassword("ถูกต้อง-123");
    expect(stored).not.toContain("123");
    expect(await verifyPassword("ถูกต้อง-123", stored)).toBe(true);
    expect(await verifyPassword("ผิด", stored)).toBe(false);
    expect(await verifyPassword("", "broken")).toBe(false);
    expect(await hashPassword("ถูกต้อง-123")).not.toBe(stored);
  });
  it("makes temporary passwords without letters that look alike", () => {
    for (let i = 0; i < 200; i++) {
      expect(temporaryPassword()).toMatch(/^[a-kmnp-zA-HJ-NP-Z2-9]{12}$/);
    }
  });
});

describe("newId", () => {
  it("works without https, where the browser has no randomUUID", () => {
    const original = crypto.randomUUID;
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    const ids = Array.from({ length: 100 }, newId);
    vi.unstubAllGlobals();
    expect(crypto.randomUUID).toBe(original);
    expect(new Set(ids).size).toBe(100);
    for (const id of ids) {
      expect(isUuid(id)).toBe(true);
      expect(id).toMatch(/^.{14}4.{4}[89ab]/);
    }
  });
});

describe("errorMessage", () => {
  it("names the row, the product and what is left", () => {
    expect(
      errorMessage({
        code: "P0001",
        message: "NOT_ENOUGH",
        detail: '{"line": 2, "code": "TOY-1", "have": 1200, "expired": 5}',
      }),
    ).toMatch(
      /^แถวที่ 2 \(TOY-1\): ของไม่พอ เบิกได้อีก 1,200 ชิ้น .*หมดอายุแล้วอีก 5/,
    );
  });
  it("never shows a technical error to a user", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(errorMessage(new Error("password authentication failed"))).toBe(
      GENERAL_ERROR,
    );
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe("addresses", () => {
  it("uses this month when the dates are missing, reversed or too far apart", () => {
    const month = { from: "2026-12-01", to: "2026-12-29" };
    for (const params of [
      {},
      { from: "2026-12-10", to: "2026-12-01" },
      { from: "2020-01-01", to: "2026-12-01" },
      { from: "x", to: "2026-12-01" },
      { from: ["2026-12-01"], to: "2026-12-02" },
    ]) {
      expect(rangeParams(params, "2026-12-29")).toEqual(month);
    }
    expect(
      rangeParams({ from: "2026-01-01", to: "2026-12-31" }, "2026-12-29"),
    ).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("leaves empty filters out", () => {
    expect(hrefWith("/x", { a: 1, b: null, c: "", d: "ก&ข" })).toBe(
      "/x?a=1&d=%E0%B8%81%26%E0%B8%82",
    );
  });
});

it("Excel never runs a product name as a formula", () => {
  for (const text of ["=1+1", "+1", "-1", "@x", "\t=1"]) {
    expect(escapeCell(text)).toBe(`'${text}`);
  }
  expect(escapeCell(-5)).toBe(-5);
});
