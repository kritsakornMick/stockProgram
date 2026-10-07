import { describe, expect, it } from "vitest";

import {
  ascCursorFilter,
  decodeCursor,
  descCursorFilter,
  encodeCursor,
  quoteFilterValue,
} from "@/lib/cursor";
import { dateParam, intParam, oneOf, uuidParam } from "@/lib/search-params";
import { searchTerm } from "@/features/stock/stock-filters";

const ID = "6b9d1b0e-1f2a-4c1b-9c3d-0123456789ab";

describe("cursor", () => {
  it("round-trips a key and an id", () => {
    const encoded = encodeCursor({ t: "90010001", id: ID });
    expect(decodeCursor(encoded)).toEqual({ t: "90010001", id: ID });
  });

  it("rejects garbage, bad ids and control characters", () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor("not-base64!!")).toBeNull();
    expect(decodeCursor(encodeCursor({ t: "x", id: "nope" }))).toBeNull();
    expect(decodeCursor(encodeCursor({ t: "a\nb", id: ID }))).toBeNull();
    expect(decodeCursor(encodeCursor({ t: "", id: ID }))).toBeNull();
    expect(decodeCursor("x".repeat(700))).toBeNull();
  });

  it("quotes and escapes a sort key before it goes into a filter", () => {
    expect(quoteFilterValue('a"b\\c,(d)')).toBe('"a\\"b\\\\c,(d)"');
    const filter = ascCursorFilter(
      "sku",
      { t: 'X"),id.eq.1,(', id: ID },
      "stock_level_id",
    );
    expect(filter).toBe(
      `sku.gt."X\\"),id.eq.1,(",and(sku.eq."X\\"),id.eq.1,(",stock_level_id.gt.${ID})`,
    );
    expect(
      descCursorFilter("created_at", {
        t: "2026-10-08T01:02:03+00:00",
        id: ID,
      }),
    ).toContain(`created_at.lt."2026-10-08T01:02:03+00:00"`);
  });
});

describe("search params", () => {
  it("accepts only well-formed values", () => {
    expect(uuidParam(ID)).toBe(ID);
    expect(uuidParam("1; drop table")).toBe("");
    expect(uuidParam(undefined)).toBe("");
    expect(dateParam("2026-02-30", "2026-01-01")).toBe("2026-01-01");
    expect(dateParam("2026-02-27", "2026-01-01")).toBe("2026-02-27");
    expect(oneOf("closed", ["", "open", "closed"] as const, "")).toBe("closed");
    expect(oneOf("weird", ["", "open", "closed"] as const, "")).toBe("");
    expect(intParam("30", 0, 3650)).toBe(30);
    expect(intParam("-1", 0, 3650)).toBeNull();
    expect(intParam("99999", 0, 3650)).toBeNull();
    expect(intParam("1e3", 0, 3650)).toBeNull();
  });

  it("removes characters that mean something inside a filter from search text", () => {
    expect(searchTerm('cat,food)(%_*"\\')).toBe("cat food");
    expect(searchTerm("   ")).toBe("");
    expect(searchTerm("อาหารแมว")).toBe("อาหารแมว");
  });
});
