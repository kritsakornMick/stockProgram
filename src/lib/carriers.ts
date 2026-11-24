// The carriers an order can ship with (Phase 4). The code is what the database stores
// (private.is_carrier_code lists the same codes); the label is what people read. A carrier may have
// a public tracking page; its address template holds {no} where the tracking number goes. The
// templates are the carriers' public pages as known when this was written: check them with the
// carrier before relying on them.

export type CarrierCode =
  | "FLASH"
  | "JT"
  | "KERRY"
  | "THAIPOST"
  | "SPX"
  | "NINJA"
  | "BEST"
  | "LALAMOVE"
  | "OWN"
  | "OTHER";

export type Carrier = {
  code: CarrierCode;
  label: string;
  // Public tracking page of the carrier, with {no} for the tracking number; null = none.
  trackingUrl: string | null;
};

export const CARRIERS: readonly Carrier[] = [
  {
    code: "FLASH",
    label: "Flash Express",
    trackingUrl: "https://www.flashexpress.co.th/fle/tracking?se={no}",
  },
  {
    code: "JT",
    label: "J&T Express",
    trackingUrl:
      "https://www.jtexpress.co.th/index/query/gzquery.html?bills={no}",
  },
  {
    code: "KERRY",
    label: "Kerry Express (KEX)",
    trackingUrl: "https://th.kerryexpress.com/th/track/?track={no}",
  },
  {
    code: "THAIPOST",
    label: "ไปรษณีย์ไทย (EMS/ลงทะเบียน)",
    trackingUrl: "https://track.thailandpost.co.th/?trackNumber={no}",
  },
  {
    code: "SPX",
    label: "Shopee Express (SPX)",
    trackingUrl: "https://spx.co.th/track?{no}",
  },
  {
    code: "NINJA",
    label: "Ninja Van",
    trackingUrl: "https://www.ninjavan.co/th-th/tracking?id={no}",
  },
  {
    code: "BEST",
    label: "Best Express",
    trackingUrl: "https://www.best-inc.co.th/track?bills={no}",
  },
  { code: "LALAMOVE", label: "Lalamove", trackingUrl: null },
  { code: "OWN", label: "รถบริษัท", trackingUrl: null },
  { code: "OTHER", label: "อื่นๆ", trackingUrl: null },
];

const BY_CODE = new Map<string, Carrier>(CARRIERS.map((c) => [c.code, c]));

export function isCarrierCode(value: unknown): value is CarrierCode {
  return typeof value === "string" && BY_CODE.has(value);
}

// "Flash Express", or the typed name for OTHER. Unknown codes show as they are.
export function carrierLabel(
  code: string | null | undefined,
  other?: string | null,
): string {
  if (!code) return "-";
  if (code === "OTHER" && other) return other;
  return BY_CODE.get(code)?.label ?? code;
}

// Letters, digits and dashes only (the same rule as the database): anything else is not a tracking
// number and never goes into a link.
const TRACKING_NO = /^[A-Za-z0-9-]{3,40}$/;

export function isTrackingNo(value: string): boolean {
  return TRACKING_NO.test(value);
}

// The carrier's public tracking link, or null when it has none or the number looks wrong.
export function carrierTrackingUrl(
  code: string | null | undefined,
  trackingNo: string | null | undefined,
): string | null {
  if (!code || !trackingNo || !TRACKING_NO.test(trackingNo)) return null;
  const template = BY_CODE.get(code)?.trackingUrl;
  return template
    ? template.replace("{no}", encodeURIComponent(trackingNo))
    : null;
}

// The carrier name without the service in brackets: "ไปรษณีย์ไทย (EMS/ลงทะเบียน)" -> "ไปรษณีย์ไทย".
export function carrierShortLabel(
  code: string | null | undefined,
  other?: string | null,
): string {
  return carrierLabel(code, other).replace(/\s*\(.*\)\s*$/, "");
}
