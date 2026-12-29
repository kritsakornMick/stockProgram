import { KIND_LABELS, type Kind } from "@/lib/kinds";
import { bangkokDateString, daysBetween, parseYmd } from "@/lib/report-dates";

// Reading what is in the address bar. Anything unexpected falls back to a safe value, so an edited or
// broken link shows the normal page instead of an error.

export type RawParams = Record<string, string | string[] | undefined>;

export function textParam(value: RawParams[string], max = 100): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function numberParam(
  value: RawParams[string],
  min: number,
  max: number,
): number | null {
  const text = textParam(value, 10);
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return number >= min && number <= max ? number : null;
}

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

export function kindParam(value: RawParams[string]): Kind | null {
  return typeof value === "string" && value in KIND_LABELS
    ? (value as Kind)
    : null;
}

export const MAX_RANGE_DAYS = 366;

// The dates of a report. Without them: this month up to today. A range that is reversed or longer than a
// year is not used.
export function rangeParams(
  params: RawParams,
  today: string = bangkokDateString(),
): { from: string; to: string } {
  const from = textParam(params.from, 10);
  const to = textParam(params.to, 10);
  const days = parseYmd(from) && parseYmd(to) ? daysBetween(from, to) : null;
  if (days !== null && days >= 0 && days <= MAX_RANGE_DAYS) return { from, to };
  return { from: `${today.slice(0, 8)}01`, to: today };
}

// The same page with other filters; empty ones are left out of the address.
export function hrefWith(
  path: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== "") {
      query.set(key, String(value));
    }
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
