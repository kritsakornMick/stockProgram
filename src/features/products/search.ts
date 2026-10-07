// Helpers for the product list: search terms and keyset-pagination cursors. Both come from the
// URL, so they are untrusted. Values are quoted for PostgREST filters so that commas,
// parentheses or dots in a SKU can never change the meaning of the filter.

export const PAGE_SIZE = 25;

// PostgREST filter values may be double-quoted; inside quotes only \ and " need escaping.
export function pgrstQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Turns what the user typed into an ILIKE pattern. LIKE wildcards in the input are escaped so
// "50%" searches for the literal text.
export function searchPattern(raw: string): string | null {
  const term = raw.trim().slice(0, 100);
  if (term === "") return null;
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

// Builds the value of an `or` filter matching the term in SKU, name, barcode or QR code.
// QR codes are stored upper-case, so that comparison uses the upper-cased term.
export function searchFilter(raw: string): string | null {
  const pattern = searchPattern(raw);
  if (!pattern) return null;
  const upper = searchPattern(raw.toUpperCase()) as string;
  return [
    `sku.ilike.${pgrstQuote(pattern)}`,
    `name.ilike.${pgrstQuote(pattern)}`,
    `barcode.ilike.${pgrstQuote(pattern)}`,
    `qr_code.ilike.${pgrstQuote(upper)}`,
  ].join(",");
}

export type Cursor = { sku: string; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify([cursor.sku, cursor.id])).toString(
    "base64url",
  );
}

// Returns null for anything that is not a cursor we produced.
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw || raw.length > 400) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    );
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      parsed[0].length <= 64 &&
      typeof parsed[1] === "string" &&
      UUID.test(parsed[1])
    ) {
      return { sku: parsed[0], id: parsed[1] };
    }
  } catch {
    return null;
  }
  return null;
}

// Rows after the cursor in (sku, id) order.
export function cursorFilter(cursor: Cursor): string {
  return `sku.gt.${pgrstQuote(cursor.sku)},and(sku.eq.${pgrstQuote(cursor.sku)},id.gt.${cursor.id})`;
}
