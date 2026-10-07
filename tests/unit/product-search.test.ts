import { describe, expect, it } from "vitest";

import {
  cursorFilter,
  decodeCursor,
  encodeCursor,
  pgrstQuote,
  searchFilter,
  searchPattern,
} from "@/features/products/search";

const ID = "3f0c9c6e-1b0e-4d7b-9b57-0c1f2f3a4b5c";

describe("pgrstQuote", () => {
  it("quotes and escapes so commas and parentheses stay inside the value", () => {
    expect(pgrstQuote("a,b)")).toBe('"a,b)"');
    expect(pgrstQuote('say "hi"')).toBe('"say \\"hi\\""');
    expect(pgrstQuote("back\\slash")).toBe('"back\\\\slash"');
  });
});

describe("searchPattern", () => {
  it("wraps the term in wildcards and escapes LIKE characters", () => {
    expect(searchPattern("cat")).toBe("%cat%");
    expect(searchPattern("50%_x")).toBe("%50\\%\\_x%");
  });

  it("returns null for blank input and caps the length", () => {
    expect(searchPattern("   ")).toBeNull();
    expect(searchPattern("a".repeat(500))?.length).toBe(102);
  });
});

describe("searchFilter", () => {
  it("searches sku, name, barcode and the upper-cased qr code", () => {
    const filter = searchFilter("p-ab") as string;
    expect(filter).toContain('sku.ilike."%p-ab%"');
    expect(filter).toContain('name.ilike."%p-ab%"');
    expect(filter).toContain('barcode.ilike."%p-ab%"');
    expect(filter).toContain('qr_code.ilike."%P-AB%"');
  });

  it("cannot be broken out of by injected filter syntax", () => {
    const filter = searchFilter('x"),id.eq.1,sku.ilike.("') as string;
    // Split on commas outside quotes (honouring backslash escapes): still exactly four conditions.
    const parts: string[] = [];
    let current = "";
    let quoted = false;
    for (let i = 0; i < filter.length; i++) {
      const char = filter[i] as string;
      if (char === "\\") {
        current += char + (filter[++i] ?? "");
        continue;
      }
      if (char === '"') quoted = !quoted;
      if (char === "," && !quoted) {
        parts.push(current);
        current = "";
        continue;
      }
      current += char;
    }
    parts.push(current);
    expect(parts).toHaveLength(4);
  });

  it("returns null for an empty search", () => {
    expect(searchFilter("")).toBeNull();
  });
});

describe("cursor", () => {
  it("round-trips", () => {
    const encoded = encodeCursor({ sku: "A,B(1)", id: ID });
    expect(decodeCursor(encoded)).toEqual({ sku: "A,B(1)", id: ID });
  });

  it("rejects garbage, wrong shapes and bad ids", () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor("not base64 json")).toBeNull();
    expect(
      decodeCursor(
        Buffer.from(JSON.stringify(["a", "nope"])).toString("base64url"),
      ),
    ).toBeNull();
    expect(
      decodeCursor(
        Buffer.from(JSON.stringify({ sku: "a", id: ID })).toString("base64url"),
      ),
    ).toBeNull();
    expect(decodeCursor("x".repeat(500))).toBeNull();
  });

  it("builds a keyset filter with a quoted sku", () => {
    expect(cursorFilter({ sku: "A,1", id: ID })).toBe(
      `sku.gt."A,1",and(sku.eq."A,1",id.gt.${ID})`,
    );
  });
});
