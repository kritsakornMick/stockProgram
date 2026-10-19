import { bangkokDateString, formatYmd, parseYmd } from "@/lib/report-dates";

// The portal lists of received goods and shipments open on the last 30 days (Bangkok dates).
export const PORTAL_DEFAULT_DAYS = 30;

export function daysAgo(today: string, days: number): string {
  const ymd = parseYmd(today);
  if (!ymd) return today;
  const date = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day - days));
  return formatYmd({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  });
}

export function portalDefaultRange(now: Date): { from: string; to: string } {
  const today = bangkokDateString(now);
  return { from: daysAgo(today, PORTAL_DEFAULT_DAYS), to: today };
}
