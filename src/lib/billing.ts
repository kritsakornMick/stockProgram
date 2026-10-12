// Billing vocabulary and the little money arithmetic the screens need (Phase 5). The invoice maths
// is done in the database; this file only names things in Thai and previews a rate card. All money
// arithmetic here is on decimal text with BigInt, never on floating-point numbers.

export const ACTIVITIES = [
  {
    key: "storage_unit_day",
    label: "ค่าฝากสินค้า",
    unit: "ต่อชิ้นต่อวัน",
    hint: "นับสต็อกคงเหลือตอนสิ้นวันทุกวัน (รวมของชำรุด) แล้วบวกกันทั้งเดือน",
    example: {
      quantity: 3000,
      text: "สต็อกเฉลี่ย 100 ชิ้น × 30 วัน = 3,000 ชิ้น-วัน",
    },
  },
  {
    key: "receive_unit",
    label: "ค่ารับสินค้าเข้า",
    unit: "ต่อชิ้น",
    hint: "ทุกชิ้นที่รับเข้าคลังในเดือน (รับตามใบรับ และนำเข้ายอดตั้งต้น)",
    example: { quantity: 500, text: "รับเข้า 500 ชิ้น" },
  },
  {
    key: "issue_unit",
    label: "ค่าเบิกสินค้าออก",
    unit: "ต่อชิ้น",
    hint: "ทุกชิ้นที่เบิกออกด้วยใบเบิก (ส่งเป็นชุด)",
    example: { quantity: 200, text: "เบิกออก 200 ชิ้น" },
  },
  {
    key: "order_pick_pack",
    label: "ค่าหยิบและแพ็กออเดอร์",
    unit: "ต่อออเดอร์",
    hint: "นับออเดอร์ที่ส่งแล้วในเดือน ตามวันที่ส่ง",
    example: { quantity: 40, text: "ส่งแล้ว 40 ออเดอร์" },
  },
  {
    key: "order_extra_item",
    label: "ค่าหยิบสินค้าชิ้นที่ 2 ขึ้นไป",
    unit: "ต่อชิ้น",
    hint: "ในออเดอร์ที่ส่งแล้ว นับจำนวนชิ้นที่เกินชิ้นแรกของแต่ละออเดอร์",
    example: { quantity: 25, text: "ชิ้นที่เกินชิ้นแรก 25 ชิ้น" },
  },
  {
    key: "return_unit",
    label: "ค่ารับสินค้าคืน",
    unit: "ต่อชิ้น",
    hint: "ทุกชิ้นที่รับคืนในเดือน (ทั้งของดีและของชำรุด)",
    example: { quantity: 3, text: "รับคืน 3 ชิ้น" },
  },
  {
    key: "monthly_minimum",
    label: "ค่าบริการขั้นต่ำต่อเดือน",
    unit: "ต่อเดือน",
    hint: "ถ้าค่าบริการรวมในเดือนต่ำกว่านี้ ระบบเพิ่มส่วนต่างให้ครบ",
    example: null,
  },
] as const;

export type ActivityKey = (typeof ACTIVITIES)[number]["key"];

export function activityLabel(key: string): string {
  return ACTIVITIES.find((activity) => activity.key === key)?.label ?? key;
}

export function isActivityKey(value: string): value is ActivityKey {
  return ACTIVITIES.some((activity) => activity.key === value);
}

export const LINE_TYPE_LABELS: Record<string, string> = {
  storage: "ค่าฝากสินค้า",
  receive: "ค่ารับสินค้าเข้า",
  issue: "ค่าเบิกสินค้าออก",
  pick_order: "ค่าหยิบและแพ็กออเดอร์",
  pick_extra_item: "ค่าหยิบชิ้นที่ 2 ขึ้นไป",
  return: "ค่ารับสินค้าคืน",
  minimum_topup: "ปรับให้ครบค่าบริการขั้นต่ำ",
  adjustment: "รายการปรับปรุง",
};

// A rate typed in a form: digits with up to 4 decimals (the database column is numeric(12,4)).
export const RATE_PATTERN = /^[0-9]{1,8}(\.[0-9]{1,4})?$/;

export function isValidRateText(text: string): boolean {
  return RATE_PATTERN.test(text.trim());
}

// "12.5" with 2 decimals is 1250n; a leading minus makes it negative.
function scaled(text: string, decimals: number): bigint {
  const trimmed = text.trim();
  const negative = trimmed.startsWith("-");
  const [whole = "0", fraction = ""] = (
    negative ? trimmed.slice(1) : trimmed
  ).split(".");
  const value =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0").slice(0, decimals));
  return negative ? -value : value;
}

function formatSatang(satang: bigint): string {
  const negative = satang < 0n;
  const digits = (negative ? -satang : satang).toString().padStart(3, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

// quantity x unit price, rounded half away from zero to 2 decimals, as text ("1250.00"). The same
// rule as round(quantity * unit_price, 2) in the database. Returns null for a bad price.
export function lineAmount(quantity: number, unitPrice: string): string | null {
  if (!Number.isInteger(quantity) || quantity < 0) return null;
  if (!isValidRateText(unitPrice)) return null;
  const product = BigInt(quantity) * scaled(unitPrice, 4); // 4 decimals
  // 4 decimals -> 2: add half of 100 and cut
  return formatSatang((product + 50n) / 100n);
}

// The sum of amounts given as decimal text with at most 2 decimals.
export function sumMoney(values: readonly string[]): string {
  let satang = 0n;
  for (const value of values) satang += scaled(value, 2);
  return formatSatang(satang);
}

export type PreviewRow = {
  key: ActivityKey;
  label: string;
  text: string;
  quantity: number;
  unitPrice: string;
  amount: string;
};

// The example of a rate card shown next to the form: a typical month of the numbers in
// ACTIVITIES[].example, priced with the rates typed now. An empty or invalid rate counts as not
// charged. The monthly minimum is applied to the sum of the other lines.
export function previewRateCard(rates: Record<string, string>): {
  rows: PreviewRow[];
  topUp: string;
  subtotal: string;
} {
  const rows: PreviewRow[] = [];
  for (const activity of ACTIVITIES) {
    if (activity.example === null) continue;
    const price = (rates[activity.key] ?? "").trim();
    const amount = lineAmount(activity.example.quantity, price);
    if (amount === null || scaled(amount, 2) === 0n) continue;
    rows.push({
      key: activity.key,
      label: activity.label,
      text: activity.example.text,
      quantity: activity.example.quantity,
      unitPrice: price,
      amount,
    });
  }
  const before = sumMoney(rows.map((row) => row.amount));
  const minimumText = (rates.monthly_minimum ?? "").trim();
  const minimum = isValidRateText(minimumText)
    ? (scaled(minimumText, 4) + 50n) / 100n
    : 0n;
  const beforeSatang = scaled(before, 2);
  const topUp = minimum > beforeSatang ? minimum - beforeSatang : 0n;
  return {
    rows,
    topUp: formatSatang(topUp),
    subtotal: formatSatang(beforeSatang + topUp),
  };
}

// Month names for the invoice period: "กันยายน 2569" (Buddhist era, as people write it).
const MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
] as const;

export function periodLabel(periodMonth: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(periodMonth);
  if (!match) return periodMonth;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[1]) + 543}` : periodMonth;
}

// "2026-09" for a month input / query parameter from "2026-09-01".
export function monthKey(periodMonth: string): string {
  return periodMonth.slice(0, 7);
}

// "2026-10-12" -> "2026-09": the month before the month of a Bangkok date.
export function previousMonthKey(today: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(today);
  if (!match) return "";
  let year = Number(match[1]);
  let month = Number(match[2]) - 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

// A month ("2026-09" or "2026-09-01") is over once the Bangkok date is in a later month.
export function isMonthClosed(month: string, today: string): boolean {
  return month.slice(0, 7) < today.slice(0, 7);
}
