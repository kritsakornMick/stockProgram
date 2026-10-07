// Keyset pagination cursors for list pages: a sort key (a timestamp, a material code ...) plus the
// row id. The cursor travels in the URL, so it is validated when read and never trusted: the sort
// key is quoted and escaped before it goes into a PostgREST filter.

export type Cursor = { t: string; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value || value.length > 600) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (typeof parsed !== "object" || parsed === null) return null;
    const { t, id } = parsed as { t?: unknown; id?: unknown };
    if (typeof t !== "string" || typeof id !== "string") return null;
    if (t.length === 0 || t.length > 200) return null;
    // No control characters in the sort key.
    // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
    if (/[\u0000-\u001f\u007f]/.test(t)) return null;
    if (!UUID.test(id)) return null;
    return { t, id };
  } catch {
    return null;
  }
}

// A value inside a PostgREST filter: double quotes around it, with backslash and quote escaped.
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Filter for "rows after the cursor" when sorting by (column desc, id desc).
export function descCursorFilter(column: string, cursor: Cursor): string {
  const value = quoteFilterValue(cursor.t);
  return `${column}.lt.${value},and(${column}.eq.${value},id.lt.${cursor.id})`;
}

// Filter for "rows after the cursor" when sorting by (column asc, idColumn asc).
export function ascCursorFilter(
  column: string,
  cursor: Cursor,
  idColumn = "id",
): string {
  const value = quoteFilterValue(cursor.t);
  return `${column}.gt.${value},and(${column}.eq.${value},${idColumn}.gt.${cursor.id})`;
}
