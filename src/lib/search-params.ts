import { parseYmd } from "@/lib/report-dates";

// Reading page search params. Everything in the URL is untrusted: each helper returns a safe
// value or the fallback.

export type RawParams = Record<string, string | string[] | undefined>;

export function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidParam(value: string | string[] | undefined): string {
  const text = one(value);
  return UUID.test(text) ? text : "";
}

export function dateParam(
  value: string | string[] | undefined,
  fallback: string,
): string {
  const text = one(value);
  return parseYmd(text) ? text : fallback;
}

export function oneOf<T extends string>(
  value: string | string[] | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  const text = one(value);
  return (allowed as readonly string[]).includes(text) ? (text as T) : fallback;
}

export function textParam(
  value: string | string[] | undefined,
  max = 100,
): string {
  return one(value).trim().slice(0, max);
}

export function intParam(
  value: string | string[] | undefined,
  min: number,
  max: number,
): number | null {
  const text = one(value).trim();
  if (!/^[0-9]{1,6}$/.test(text)) return null;
  const number = Number(text);
  return number >= min && number <= max ? number : null;
}

// Like intParam, but a leading minus is allowed (for example -1 = "already expired").
export function signedIntParam(
  value: string | string[] | undefined,
  min: number,
  max: number,
): number | null {
  const text = one(value).trim();
  if (!/^-?[0-9]{1,6}$/.test(text)) return null;
  const number = Number(text);
  return number >= min && number <= max ? number : null;
}
