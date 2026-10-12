// Quantities are stored in the base unit (EA). People think in packs, so a quantity is shown as
// "12 CS + 5 EA" using the largest pack size of the product.

export type PackSize = { uom: string | null; perUnit: number | null };

export function formatPackQty(
  qtyEa: number,
  pack: PackSize,
  unit: string = "EA",
): string {
  const number = (value: number) => value.toLocaleString("th-TH");
  const perUnit = pack.perUnit ?? 0;
  if (!pack.uom || perUnit < 2 || Math.abs(qtyEa) < perUnit) {
    return `${number(qtyEa)} ${unit}`;
  }
  const sign = qtyEa < 0 ? -1 : 1;
  const absolute = Math.abs(qtyEa);
  const packs = Math.floor(absolute / perUnit);
  const rest = absolute % perUnit;
  const head = `${number(sign * packs)} ${pack.uom}`;
  return rest === 0 ? head : `${head} + ${number(rest)} ${unit}`;
}

// The quantity shown next to a unit switch: "3 CS = 72 EA".
export function describeEntry(
  qty: number,
  uom: string,
  perUnit: number,
  unit: string = "EA",
): string {
  return `${qty.toLocaleString("th-TH")} ${uom} = ${(qty * perUnit).toLocaleString("th-TH")} ${unit}`;
}

export type ExpiryState = "expired" | "soon" | "ok" | "none";

// Lots expiring within 30 days are yellow (warning), expired lots are red (docs/phase-2 B7).
export const EXPIRY_WARNING_DAYS = 30;

export function expiryState(daysToExpiry: number | null): ExpiryState {
  if (daysToExpiry === null) return "none";
  if (daysToExpiry < 0) return "expired";
  if (daysToExpiry <= EXPIRY_WARNING_DAYS) return "soon";
  return "ok";
}
