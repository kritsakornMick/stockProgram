import { randomInt } from "node:crypto";

// Temporary passwords handed to new users. Characters that are easy to confuse when read aloud
// or typed from a message (0/O, 1/l/I) are left out. Server-side only (uses node:crypto).
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%&*?";
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

export const TEMP_PASSWORD_LENGTH = 16;
export const TEMP_PASSWORD_CHARSET = ALL;

function pick(chars: string): string {
  return chars.charAt(randomInt(chars.length));
}

// 16 characters with at least one upper-case letter, lower-case letter, digit and symbol.
// randomInt is uniform (rejection sampling), so there is no modulo bias.
export function generateTempPassword(length = TEMP_PASSWORD_LENGTH): string {
  if (length < 8) throw new Error("temporary password is too short");
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(ALL));
  // Fisher-Yates shuffle so the guaranteed characters are not always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
  }
  return chars.join("");
}
