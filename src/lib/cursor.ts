// Keyset pagination cursors for list pages: a timestamp (or any sortable text) plus the row id.
// The cursor travels in the URL, so it is validated when read and never trusted.

export type Cursor = { t: string; id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value || value.length > 300) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (typeof parsed !== "object" || parsed === null) return null;
    const { t, id } = parsed as { t?: unknown; id?: unknown };
    if (typeof t !== "string" || typeof id !== "string") return null;
    // Timestamps and plain keys only: these values are put into a PostgREST filter.
    if (!/^[0-9A-Za-z:+.\- _]{1,64}$/.test(t)) return null;
    if (!UUID.test(id)) return null;
    return { t, id };
  } catch {
    return null;
  }
}

// PostgREST filter for "rows after the cursor" when sorting by (column desc, id desc).
export function descCursorFilter(column: string, cursor: Cursor): string {
  return `${column}.lt."${cursor.t}",and(${column}.eq."${cursor.t}",id.lt.${cursor.id})`;
}
