import type {
  BuyerProfile,
  CompanyProfile,
  InvoiceLineDetail,
} from "@/features/billing/types";

// Reading the jsonb values the invoice carries (the seller block, the buyer block, the day-by-day
// detail of a line). Everything in a jsonb column is untrusted shape: each reader returns safe
// text, never throws.

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseCompanyProfile(value: unknown): CompanyProfile {
  const raw = record(value);
  return {
    sample: raw.sample === true,
    name: text(raw.name),
    taxId: text(raw.tax_id),
    branch: text(raw.branch),
    address: text(raw.address),
    phone: text(raw.phone),
    email: text(raw.email),
    paymentNote: text(raw.payment_note),
  };
}

// The jsonb the settings table stores for a profile.
export function companyProfileJson(
  profile: Omit<CompanyProfile, "sample">,
): Record<string, string | boolean> {
  return {
    sample: false,
    name: profile.name,
    tax_id: profile.taxId,
    branch: profile.branch,
    address: profile.address,
    phone: profile.phone,
    email: profile.email,
    payment_note: profile.paymentNote,
  };
}

export function parseBuyerProfile(value: unknown): BuyerProfile {
  const raw = record(value);
  return {
    code: text(raw.code),
    name: text(raw.name),
    address: text(raw.address),
    contactName: text(raw.contact_name),
    phone: text(raw.phone),
    email: text(raw.email),
  };
}

export function parseLineDetail(value: unknown): InvoiceLineDetail[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const raw = record(item);
    const day = text(raw.day);
    const quantity = Number(raw.quantity);
    return day && Number.isFinite(quantity) ? [{ day, quantity }] : [];
  });
}
