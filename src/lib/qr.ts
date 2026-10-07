// Parsing of scanned codes. A scanned value is untrusted input: it is cleaned, matched
// against known shapes, and never used as-is (docs/STANDARDS.md §6).

// Crockford base32 without I, L, O, U. Matches private.gen_code() in the database.
const CODE_BODY = "[0-9A-HJKMNP-TV-Z]{8}";
const ENTITY_CODE = new RegExp(`^(P|L|O)-${CODE_BODY}$`);
const SERIAL_CODE = new RegExp(`^S-${CODE_BODY}$`);
const BARCODE = /^[0-9]{8,14}$/;

export type ScanResult =
  | { kind: "product" | "location" | "order" | "serial"; code: string }
  | { kind: "barcode"; value: string }
  | { kind: "unknown" };

const ENTITY_KINDS = {
  P: "product",
  L: "location",
  O: "order",
} as const;

// Trims, removes control characters (scanner suffixes such as \r\n or \t) and uppercases.
export function cleanScan(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim()
    .toUpperCase();
}

// Manufacturer serial numbers have no fixed shape: they come back as "barcode" (digits only)
// or "unknown" and are resolved by context in later phases.
export function parseScan(raw: string): ScanResult {
  const value = cleanScan(raw);

  const entity = ENTITY_CODE.exec(value);
  if (entity) {
    const prefix = entity[1] as keyof typeof ENTITY_KINDS;
    return { kind: ENTITY_KINDS[prefix], code: value };
  }
  if (SERIAL_CODE.test(value)) {
    return { kind: "serial", code: value };
  }
  if (BARCODE.test(value)) {
    return { kind: "barcode", value };
  }
  return { kind: "unknown" };
}
