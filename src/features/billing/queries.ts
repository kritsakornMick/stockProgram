import "server-only";

import {
  parseBuyerProfile,
  parseCompanyProfile,
  parseLineDetail,
} from "@/features/billing/profile";
import type {
  BillingMonthRow,
  CompanyProfile,
  InvoiceAdjustment,
  InvoiceHeader,
  InvoiceLine,
  InvoiceStatus,
  RateCardView,
} from "@/features/billing/types";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";

// Read helpers of the billing pages. Admin pages use an admin client (row-level security shows the
// billing tables to a verified admin only); the portal helpers use a customer client, so the same
// policies show only the customer's own finalized invoices.

function isInvoiceStatus(value: string): value is InvoiceStatus {
  return value === "draft" || value === "finalized" || value === "void";
}

const INVOICE_COLUMNS =
  "id, invoice_no, customer_id, period_month, status, is_preview, subtotal, vat_rate, vat_amount, total, seller_profile, buyer_profile, generated_at, finalized_at, voided_at, void_reason, customers(code, name)";

type InvoiceRow = {
  id: string;
  invoice_no: string | null;
  customer_id: string;
  period_month: string;
  status: string;
  is_preview: boolean;
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  total: number;
  seller_profile: unknown;
  buyer_profile: unknown;
  generated_at: string;
  finalized_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  customers: { code: string; name: string } | null;
};

function toHeader(row: InvoiceRow): InvoiceHeader {
  return {
    id: row.id,
    invoiceNo: row.invoice_no,
    customerId: row.customer_id,
    customerCode: row.customers?.code ?? "",
    customerName: row.customers?.name ?? "",
    periodMonth: row.period_month,
    status: isInvoiceStatus(row.status) ? row.status : "draft",
    isPreview: row.is_preview,
    subtotal: Number(row.subtotal),
    vatRate: Number(row.vat_rate),
    vatAmount: Number(row.vat_amount),
    total: Number(row.total),
    seller: parseCompanyProfile(row.seller_profile),
    buyer: parseBuyerProfile(row.buyer_profile),
    generatedAt: row.generated_at,
    finalizedAt: row.finalized_at,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
  };
}

async function loadInvoiceFor(
  roles: readonly ("admin" | "staff" | "customer")[],
  invoiceId: string,
  withAdjustments: boolean,
): Promise<{
  invoice: InvoiceHeader;
  lines: InvoiceLine[];
  adjustments: InvoiceAdjustment[];
} | null> {
  const supabase = await createGuardedClient(roles, {
    mfa: roles.includes("admin"),
  });
  const { data: row, error } = await supabase
    .from("invoices")
    .select(INVOICE_COLUMNS)
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) {
    logger.error("billing.invoice_failed", error);
    return null;
  }
  if (!row) return null;
  const [lines, adjustments] = await Promise.all([
    supabase
      .from("invoice_lines")
      .select(
        "id, sort_order, line_type, description_th, unit_th, quantity, unit_price, amount, detail, adjustment_id",
      )
      .eq("invoice_id", invoiceId)
      .order("sort_order"),
    withAdjustments
      ? supabase
          .from("invoice_adjustments")
          .select("id, description_th, quantity, unit_price, reason")
          .eq("invoice_id", invoiceId)
          .order("created_at")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (lines.error || adjustments.error) {
    logger.error(
      "billing.invoice_lines_failed",
      lines.error ?? adjustments.error,
    );
    return null;
  }
  return {
    invoice: toHeader(row as unknown as InvoiceRow),
    lines: lines.data.map((line): InvoiceLine => ({
      id: line.id,
      sortOrder: line.sort_order,
      lineType: line.line_type,
      description: line.description_th,
      unit: line.unit_th,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unit_price),
      amount: Number(line.amount),
      detail: parseLineDetail(line.detail),
      adjustmentId: line.adjustment_id,
    })),
    adjustments: adjustments.data.map((adjustment): InvoiceAdjustment => ({
      id: adjustment.id,
      description: adjustment.description_th,
      quantity: Number(adjustment.quantity),
      unitPrice: Number(adjustment.unit_price),
      reason: adjustment.reason,
      amount: Number(
        lines.data.find((line) => line.adjustment_id === adjustment.id)
          ?.amount ?? 0,
      ),
    })),
  };
}

// One invoice for an admin (any status).
export function loadAdminInvoice(invoiceId: string) {
  return loadInvoiceFor(["admin"], invoiceId, true);
}

// One finalized invoice of the signed-in customer (row-level security: nothing else is visible).
export function loadPortalInvoice(invoiceId: string) {
  return loadInvoiceFor(["customer"], invoiceId, false);
}

// Every customer with the invoice of one month (the draft or the finalized one) and how many were
// voided before. The month is the first day, YYYY-MM-01.
export async function loadBillingMonth(
  periodMonth: string,
): Promise<{ rows: BillingMonthRow[]; failed: boolean }> {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const [customers, invoices] = await Promise.all([
    supabase
      .from("customers")
      .select("id, code, name, is_active")
      .order("code"),
    supabase
      .from("invoices")
      .select(
        "id, customer_id, status, invoice_no, is_preview, subtotal, total, generated_at",
      )
      .eq("period_month", periodMonth),
  ]);
  if (customers.error || invoices.error) {
    logger.error("billing.month_failed", customers.error ?? invoices.error);
    return { rows: [], failed: true };
  }
  return {
    failed: false,
    rows: customers.data.map((customer): BillingMonthRow => {
      const own = invoices.data.filter(
        (row) => row.customer_id === customer.id,
      );
      const live = own.find((row) => row.status !== "void");
      return {
        customerId: customer.id,
        customerCode: customer.code,
        customerName: customer.name,
        isActive: customer.is_active,
        invoice: live
          ? {
              id: live.id,
              status: isInvoiceStatus(live.status) ? live.status : "draft",
              invoiceNo: live.invoice_no,
              isPreview: live.is_preview,
              subtotal: Number(live.subtotal),
              total: Number(live.total),
              generatedAt: live.generated_at,
            }
          : null,
        voided: own.filter((row) => row.status === "void").length,
      };
    }),
  };
}

export async function loadRateCards(
  customerId: string,
): Promise<RateCardView[] | null> {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("rate_cards")
    .select(
      "id, effective_from, is_sample, note, rate_card_lines(activity, unit_price)",
    )
    .eq("customer_id", customerId)
    .order("effective_from", { ascending: false });
  if (error) {
    logger.error("billing.rate_cards_failed", error);
    return null;
  }
  return data.map((card): RateCardView => ({
    id: card.id,
    effectiveFrom: card.effective_from,
    isSample: card.is_sample,
    note: card.note,
    rates: Object.fromEntries(
      card.rate_card_lines.map((line) => [
        line.activity,
        String(line.unit_price),
      ]),
    ),
  }));
}

// The VAT rate and the company profile of the invoice header (admin settings page).
export async function loadBillingSettings(): Promise<{
  vatRate: number;
  profile: CompanyProfile;
}> {
  const supabase = await createGuardedClient(["admin"], { mfa: true });
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", ["vat_rate", "company_profile"]);
  if (error) logger.error("billing.settings_failed", error);
  const byKey = new Map((data ?? []).map((row) => [row.key, row.value]));
  const vat = byKey.get("vat_rate");
  return {
    vatRate: typeof vat === "number" ? vat : 7,
    profile: parseCompanyProfile(byKey.get("company_profile")),
  };
}

// The signed-in customer's finalized invoices, newest month first.
export async function loadPortalInvoices(): Promise<{
  rows: {
    id: string;
    invoiceNo: string;
    periodMonth: string;
    total: number;
    finalizedAt: string | null;
  }[];
  failed: boolean;
}> {
  const supabase = await createGuardedClient(["customer"]);
  const { data, error } = await supabase
    .from("invoices")
    .select("id, invoice_no, period_month, total, finalized_at")
    .order("period_month", { ascending: false })
    .limit(60);
  if (error) {
    logger.error("billing.portal_list_failed", error);
    return { rows: [], failed: true };
  }
  return {
    failed: false,
    rows: data.flatMap((row) =>
      row.invoice_no
        ? [
            {
              id: row.id,
              invoiceNo: row.invoice_no,
              periodMonth: row.period_month,
              total: Number(row.total),
              finalizedAt: row.finalized_at,
            },
          ]
        : [],
    ),
  };
}
