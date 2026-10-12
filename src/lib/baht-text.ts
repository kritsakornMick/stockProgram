// Thai words for an amount of money ("ตัวอักษร" line of an invoice): 1,234.50 is
// "หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์". Money never goes through floating-point math here: the
// amount is read as decimal text, rounded half away from zero to whole satang with BigInt, and then
// spelled. Unit-tested in tests/unit/baht-text.test.ts.

const DIGITS = [
  "ศูนย์",
  "หนึ่ง",
  "สอง",
  "สาม",
  "สี่",
  "ห้า",
  "หก",
  "เจ็ด",
  "แปด",
  "เก้า",
] as const;

// Names of the places inside a group of six digits, from the units up.
const PLACES = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"] as const;

const MILLION = 1_000_000n;
const MAX_SATANG = 999_999_999_999_99n; // 999,999,999,999.99

// Spells 1 to 999,999. `joined` is true when something is spelled before it (a million group), which
// makes a final 1 read "เอ็ด" (1,000,001 is "หนึ่งล้านเอ็ด").
function spellGroup(value: number, joined: boolean): string {
  const digits = String(value).padStart(6, "0");
  let words = "";
  for (let index = 0; index < 6; index += 1) {
    const digit = Number(digits[index]);
    const place = 5 - index;
    if (digit === 0) continue;
    if (place === 1) {
      // tens: 10 = สิบ, 20 = ยี่สิบ, 30 = สามสิบ
      words +=
        digit === 1 ? "สิบ" : digit === 2 ? "ยี่สิบ" : `${DIGITS[digit]}สิบ`;
    } else if (place === 0) {
      // units: a 1 after a tens, hundreds... digit (or after a million group) reads "เอ็ด"
      words += digit === 1 && (value > 1 || joined) ? "เอ็ด" : DIGITS[digit];
    } else {
      words += `${DIGITS[digit]}${PLACES[place]}`;
    }
  }
  return words;
}

// Spells a whole number, million group by million group.
function spellInteger(value: bigint): string {
  if (value === 0n) return DIGITS[0];
  const high = value / MILLION;
  const low = Number(value % MILLION);
  const highWords = high > 0n ? `${spellInteger(high)}ล้าน` : "";
  const lowWords = low > 0 ? spellGroup(low, high > 0n) : "";
  return highWords + lowWords;
}

// "1234.5" -> 123450n (satang), rounded half away from zero when there are more than 2 decimals.
function toSatang(input: string | number): bigint {
  if (typeof input === "number" && !Number.isFinite(input)) {
    throw new RangeError("amount is not a finite number");
  }
  // A number is written with 4 decimals (never in exponent form) and rounded from there.
  const text = typeof input === "number" ? input.toFixed(4) : input.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new RangeError("amount is not a decimal number");
  const [, sign, whole = "0", fraction = ""] = match;
  const padded = `${fraction}000`;
  let satang = BigInt(whole) * 100n + BigInt(padded.slice(0, 2));
  // the third decimal decides the rounding (5 or more rounds away from zero)
  if (Number(padded[2]) >= 5) satang += 1n;
  return sign ? -satang : satang;
}

export function bahtText(amount: string | number): string {
  const total = toSatang(amount);
  const negative = total < 0n;
  const satang = negative ? -total : total;
  if (satang > MAX_SATANG) throw new RangeError("amount is too large");

  const baht = satang / 100n;
  const cents = satang % 100n;
  const prefix = negative && satang !== 0n ? "ลบ" : "";
  if (cents === 0n) return `${prefix}${spellInteger(baht)}บาทถ้วน`;
  const satangWords = `${spellInteger(cents)}สตางค์`;
  return baht === 0n
    ? `${prefix}${satangWords}`
    : `${prefix}${spellInteger(baht)}บาท${satangWords}`;
}
