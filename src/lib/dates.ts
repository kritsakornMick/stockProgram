// Dates are shown in Thai, in the Asia/Bangkok time zone (docs/STANDARDS.md §7). Timestamps come
// from the database as ISO 8601 strings (timestamptz); business dates (expiry) come as YYYY-MM-DD.

const TIME_ZONE = "Asia/Bangkok";

const dateTimeFormat = new Intl.DateTimeFormat("th-TH", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const dateFormat = new Intl.DateTimeFormat("th-TH", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
});

// The Bangkok calendar day (YYYY-MM-DD) of a timestamp: the day a business rule counts in.
const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function bangkokDay(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : dayFormat.format(date);
}

export function isBangkokToday(
  iso: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const day = bangkokDay(iso);
  return day !== null && day === bangkokDay(now);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : dateTimeFormat.format(date);
}

// A date without a time (for example a lot's BBD). It is formatted from the calendar date
// itself, so the viewer's time zone can never shift it by a day.
export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return "-";
  const [, year, month, day] = match;
  const date = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), 12),
  );
  return dateFormat.format(date);
}

export function formatNumber(value: number): string {
  return value.toLocaleString("th-TH");
}

// Christian-era DD/MM/YYYY, from the calendar date itself (no time zone shift). Used for every
// BBD (it must match what is printed on the packaging) and for the client reports and their
// exports, which the brand owner reads in English (Phase 2 review MINOR-2).
export function formatDateCe(value: string | null | undefined): string {
  if (!value) return "-";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return "-";
  const [, year, month, day] = match;
  const probe = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  if (
    probe.getUTCFullYear() !== Number(year) ||
    probe.getUTCMonth() !== Number(month) - 1 ||
    probe.getUTCDate() !== Number(day)
  ) {
    return "-";
  }
  return `${day}/${month}/${year}`;
}

export function formatBbd(value: string | null | undefined): string {
  return formatDateCe(value);
}
