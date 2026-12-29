// Trims a scanned code, removes control characters (scanner suffixes such as \r\n or \t) and
// uppercases it. What was scanned is still untrusted: it is only ever looked up in the database.
export function cleanScan(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim()
    .toUpperCase();
}
