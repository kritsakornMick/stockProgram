// The serial numbers typed or scanned while receiving. Pure helpers shared by the invoice receipt
// screen and quick receive; the database still checks everything (SERIAL_EXISTS, count, duplicates).

export const MAX_SERIALS = 1000;

export type AddSerialResult =
  | { ok: true; serials: string[] }
  | { ok: false; reason: "empty" | "duplicate" | "too_long" | "full" };

// One serial from a scan or from typing: trimmed, control characters removed (scanner suffixes),
// case kept as scanned. A repeat of a serial already in the list is refused.
export function addSerial(current: string[], raw: string): AddSerialResult {
  const value = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  if (value === "") return { ok: false, reason: "empty" };
  if (value.length > 100) return { ok: false, reason: "too_long" };
  if (current.includes(value)) return { ok: false, reason: "duplicate" };
  if (current.length >= MAX_SERIALS) return { ok: false, reason: "full" };
  return { ok: true, serials: [...current, value] };
}

// Pasted text with one serial per line. Returns the merged list and the serials that were left
// out because they were repeated.
export function addSerialLines(
  current: string[],
  text: string,
): { serials: string[]; duplicates: string[] } {
  let serials = current;
  const duplicates: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const result = addSerial(serials, line);
    if (result.ok) serials = result.serials;
    else if (result.reason === "duplicate") duplicates.push(line.trim());
  }
  return { serials, duplicates };
}
