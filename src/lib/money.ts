// Money (docs/phase-3b): THB only. Amounts are calculated in the database (numeric) and only
// FORMATTED here; nothing in the app adds, multiplies or averages money with JavaScript floats.
// The one conversion the screens need (a cost typed per pack shown per EA) is done on decimal
// strings with BigInt, so it is exact.

const thb = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const cost = new Intl.NumberFormat("th-TH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

// The number format of money cells in Excel files.
export const EXCEL_MONEY_FORMAT = "#,##0.00";

export type MoneyInput = string | number | null | undefined;

function toNumber(value: MoneyInput): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

const amount = new Intl.NumberFormat("th-TH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// 1,440.00 (2 decimals, no currency sign) for tables whose header says "บาท".
export function formatAmount(value: MoneyInput): string {
  const number = toNumber(value);
  return number === null ? "-" : amount.format(number);
}

// ฿1,234.56 (2 decimals). Null (no cost known) gives the dash.
export function formatThb(value: MoneyInput): string {
  const number = toNumber(value);
  return number === null ? "-" : thb.format(number);
}

// A cost per unit: 2 to 4 decimals (20.00, 4.1667), without the currency sign.
export function formatUnitCost(value: MoneyInput): string {
  const number = toNumber(value);
  return number === null ? "-" : cost.format(number);
}

// For the KPI cards: ฿1.24M, ฿85.5K, ฿730.00.
export function formatThbCompact(value: MoneyInput): string {
  const number = toNumber(value);
  if (number === null) return "-";
  // The database gives at most 2 decimals, so this string is exact.
  const cents = BigInt(number.toFixed(2).replace(".", ""));
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const sign = negative ? "-" : "";
  const units: [string, bigint][] = [
    ["B", 1_000_000_000n],
    ["M", 1_000_000n],
    ["K", 1_000n],
  ];
  for (const [suffix, size] of units) {
    if (absolute >= size * 100n) {
      // hundredths of the unit, rounded half up
      const hundredths = (absolute * 2n + size) / (2n * size);
      const whole = hundredths / 100n;
      const fraction = (hundredths % 100n).toString().padStart(2, "0");
      const text =
        fraction === "00"
          ? `${whole}`
          : `${whole}.${fraction}`.replace(/0$/, "");
      return `${sign}฿${text}${suffix}`;
    }
  }
  return thb.format(number);
}

// The total of amounts the database gave (at most 2 decimals each), for a product row that groups
// lots. It adds whole satang with BigInt, so it is exact. Unknown amounts (null) are skipped and
// counted in `unknown`; `total` is null when no amount is known.
export function sumAmounts(values: MoneyInput[]): {
  total: string | null;
  unknown: number;
} {
  let satang = 0n;
  let known = 0;
  for (const value of values) {
    const number = toNumber(value);
    if (number === null) continue;
    satang += BigInt(number.toFixed(2).replace(".", ""));
    known += 1;
  }
  if (known === 0) return { total: null, unknown: values.length };
  const negative = satang < 0n;
  const digits = (negative ? -satang : satang).toString().padStart(3, "0");
  return {
    total: `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`,
    unknown: values.length - known,
  };
}

// A price typed in a form: digits with up to 2 decimals (THB per unit). 0 is a price (free goods).
export const PRICE_PATTERN = /^[0-9]{1,12}(\.[0-9]{1,2})?$/;

export function isValidPriceText(text: string): boolean {
  return PRICE_PATTERN.test(text.trim());
}

// A price of 0 means free goods (samples, promotion goods): the screens show a badge for it.
export function isFreePrice(text: string | number | null | undefined): boolean {
  if (text === null || text === undefined) return false;
  const value = String(text).trim();
  return PRICE_PATTERN.test(value) && /^0+(\.0+)?$/.test(value);
}

// "480" per pack of 24 = "20.00" per EA, rounded half up to 2 decimals (the price column has 2
// decimals). Decimal strings with BigInt, so it is exact. Null for a bad price or pack size.
export function pricePerBase(text: string, qtyPerUnit: number): string | null {
  const trimmed = text.trim();
  if (
    !PRICE_PATTERN.test(trimmed) ||
    !Number.isInteger(qtyPerUnit) ||
    qtyPerUnit < 1
  ) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const scaled = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const divisor = BigInt(qtyPerUnit);
  const rounded = (scaled * 2n + divisor) / (2n * divisor);
  const digits = rounded.toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

// A cost typed in a form: digits with up to 4 decimals, as the database accepts it.
export const COST_PATTERN = /^[0-9]{1,10}(\.[0-9]{1,4})?$/;

export function isValidCostText(text: string): boolean {
  return COST_PATTERN.test(text.trim());
}

// "480" per pack of 24 = "20.0000" per EA. Decimal strings in, decimal string out, rounded half
// up to 4 decimals. Returns null when the text is not a valid cost or the pack size is below 1.
export function costPerBase(text: string, qtyPerUnit: number): string | null {
  const trimmed = text.trim();
  if (
    !COST_PATTERN.test(trimmed) ||
    !Number.isInteger(qtyPerUnit) ||
    qtyPerUnit < 1
  ) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  const scaled = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, "0"));
  const divisor = BigInt(qtyPerUnit);
  const rounded = (scaled * 2n + divisor) / (2n * divisor);
  const digits = rounded.toString().padStart(5, "0");
  return `${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

// The text shown next to a cost typed per pack: "= 20.00 บาท/EA".
export function describeCostPerBase(
  text: string,
  qtyPerUnit: number,
  unit: string,
): string | null {
  const perBase = costPerBase(text, qtyPerUnit);
  return perBase === null ? null : `= ${formatUnitCost(perBase)} บาท/${unit}`;
}
