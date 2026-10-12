"use server";

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { companyProfileJson } from "@/features/billing/profile";
import {
  adjustmentSchema,
  companyProfileSchema,
  generateAllSchema,
  generateDraftSchema,
  invoiceIdSchema,
  rateCardSchema,
  removeAdjustmentSchema,
  vatSchema,
  voidInvoiceSchema,
} from "@/features/billing/schemas";
import { authorizeAction } from "@/lib/auth";
import { ACTIVITIES } from "@/lib/billing";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import {
  failureFrom,
  fieldErrorsFrom,
  formDataToObject,
  type FormState,
} from "@/lib/form-state";
import { logger } from "@/lib/logger";

// Billing server actions. Every one: authorize (an admin with a verified second step) -> zod parse
// -> the user-scoped client (RLS applies) -> an RPC that checks the caller again -> map errors to
// Thai. Amounts travel as decimal text and are calculated in the database.

const ADMIN = ["admin"] as const;
const OPTIONS = { mfa: true } as const;

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

function invalid<T>(message?: string): ActionResult<T> {
  return fail({ ...actionError("VALIDATION_FAILED"), detail: message });
}

function revalidateBilling(invoiceId?: string) {
  for (const path of ["/admin/billing", "/dashboard", "/portal/invoices"]) {
    revalidatePath(path);
  }
  if (invoiceId) revalidatePath(`/admin/billing/invoices/${invoiceId}`);
}

// A stable uuid for (one request, one customer), so a repeated bulk request repeats each call
// with the same key.
function deriveKey(base: string, suffix: string): string {
  const hex = createHash("sha256").update(`${base}:${suffix}`).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

const draftResultSchema = z.object({
  id: z.uuid(),
  is_preview: z.boolean(),
  total: z.number(),
});

// ---- invoices -------------------------------------------------------------------------------

export async function generateDraftAction(
  input: unknown,
): Promise<ActionResult<{ id: string; isPreview: boolean }>> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = generateDraftSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "generate_invoice_draft", {
    p_customer_id: parsed.data.customerId,
    p_month: parsed.data.month,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = draftResultSchema.safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateBilling(result.data.id);
  return {
    ok: true,
    data: { id: result.data.id, isPreview: result.data.is_preview },
  };
}

// Drafts for every active customer that has no finalized invoice for the month. A customer whose
// draft fails does not stop the others; the answer says how many worked and which did not.
export async function generateAllDraftsAction(input: unknown): Promise<
  ActionResult<{
    done: number;
    skipped: number;
    failed: { code: string; message: string }[];
  }>
> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = generateAllSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();

  const { data: customers, error: customersError } = await supabase
    .from("customers")
    .select("id, code")
    .eq("is_active", true)
    .order("code");
  if (customersError) {
    logger.error("billing.customers_failed", customersError);
    return fail(actionError("UNKNOWN"));
  }
  const { data: invoices, error: invoicesError } = await supabase
    .from("invoices")
    .select("customer_id")
    .eq("period_month", parsed.data.month)
    .eq("status", "finalized");
  if (invoicesError) {
    logger.error("billing.invoices_failed", invoicesError);
    return fail(actionError("UNKNOWN"));
  }
  const finalized = new Set(invoices.map((row) => row.customer_id));

  let done = 0;
  let skipped = 0;
  const failed: { code: string; message: string }[] = [];
  for (const customer of customers) {
    if (finalized.has(customer.id)) {
      skipped += 1;
      continue;
    }
    const { error } = await rpc(supabase, "generate_invoice_draft", {
      p_customer_id: customer.id,
      p_month: parsed.data.month,
      p_idempotency_key: deriveKey(parsed.data.idempotencyKey, customer.id),
    });
    if (error) {
      const mapped = toActionError(error);
      failed.push({ code: customer.code, message: mapped.message });
    } else {
      done += 1;
    }
  }
  revalidateBilling();
  return { ok: true, data: { done, skipped, failed } };
}

export async function finalizeInvoiceAction(
  input: unknown,
): Promise<ActionResult<{ invoiceNo: string }>> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = invoiceIdSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "finalize_invoice", {
    p_invoice_id: parsed.data.invoiceId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  const result = z.object({ invoice_no: z.string() }).safeParse(data);
  if (!result.success) return fail(actionError("UNKNOWN"));
  revalidateBilling(parsed.data.invoiceId);
  return { ok: true, data: { invoiceNo: result.data.invoice_no } };
}

export async function voidInvoiceAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = voidInvoiceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        ...actionError("REASON_REQUIRED"),
        detail: parsed.error.issues[0]?.message,
      },
    };
  }
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "void_invoice", {
    p_invoice_id: parsed.data.invoiceId,
    p_reason: parsed.data.reason,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateBilling(parsed.data.invoiceId);
  return { ok: true, data: null };
}

// ---- manual charges -------------------------------------------------------------------------

export async function addAdjustmentAction(
  input: unknown,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = adjustmentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message);
  const value = parsed.data;
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "add_invoice_adjustment", {
    p_invoice_id: value.invoiceId,
    p_description_th: value.description,
    p_quantity: Number(value.quantity),
    p_unit_price: Number(value.unitPrice),
    p_reason: value.reason,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateBilling(value.invoiceId);
  return { ok: true, data: null };
}

export async function removeAdjustmentAction(
  input: unknown,
  invoiceId: string,
): Promise<ActionResult<null>> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return fail(auth.error);
  const parsed = removeAdjustmentSchema.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "remove_invoice_adjustment", {
    p_adjustment_id: parsed.data.adjustmentId,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return fail(toActionError(error));
  revalidateBilling(
    z.uuid().safeParse(invoiceId).success ? invoiceId : undefined,
  );
  return { ok: true, data: null };
}

// ---- rate cards -----------------------------------------------------------------------------

// The rate card form. The browser sends rate_<activity> fields; an empty field means the activity is
// not charged.
export async function saveRateCardAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return failureFrom(auth.error);
  const raw = formDataToObject(formData);
  const parsed = rateCardSchema.safeParse({
    ...raw,
    rates: Object.fromEntries(
      ACTIVITIES.map((activity) => [
        activity.key,
        raw[`rate_${activity.key}`] ?? "",
      ]),
    ),
  });
  if (!parsed.success) {
    const errors = fieldErrorsFrom(parsed.error);
    // rates.receive_unit -> rate_receive_unit, the field name in the form
    return {
      ok: false,
      fieldErrors: Object.fromEntries(
        Object.entries(errors).map(([key, message]) => [
          key.startsWith("rates.") ? `rate_${key.slice(6)}` : key,
          message,
        ]),
      ),
    };
  }
  const value = parsed.data;
  const lines = ACTIVITIES.flatMap((activity) => {
    const price = value.rates[activity.key];
    return price === "" ? [] : [{ activity: activity.key, unit_price: price }];
  });
  const supabase = await createUserDb();
  const { error } = await rpc(supabase, "save_rate_card", {
    p_customer_id: value.customerId,
    p_effective_from: value.effectiveFrom,
    p_lines: lines,
    p_note: value.note,
    p_idempotency_key: value.idempotencyKey,
  });
  if (error) return failureFrom(toActionError(error));
  revalidatePath("/admin/billing/rates");
  return { ok: true, message: "บันทึกอัตราค่าบริการเรียบร้อย" };
}

// ---- settings: VAT and the company profile -------------------------------------------------

export async function updateVatAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return failureFrom(auth.error);
  const parsed = vatSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const supabase = await createUserDb();
  const { error } = await supabase
    .from("app_settings")
    .update({ value: parsed.data.vatRate })
    .eq("key", "vat_rate");
  if (error) return failureFrom(toActionError(error));
  revalidatePath("/admin/settings");
  return { ok: true, message: "บันทึกอัตราภาษีมูลค่าเพิ่มเรียบร้อย" };
}

export async function updateCompanyProfileAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const auth = await authorizeAction(ADMIN, OPTIONS);
  if (!auth.ok) return failureFrom(auth.error);
  const parsed = companyProfileSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) {
    return { ok: false, fieldErrors: fieldErrorsFrom(parsed.error) };
  }
  const supabase = await createUserDb();
  const { error } = await supabase
    .from("app_settings")
    .update({ value: companyProfileJson(parsed.data) })
    .eq("key", "company_profile");
  if (error) return failureFrom(toActionError(error));
  revalidatePath("/admin/settings");
  return {
    ok: true,
    message:
      'บันทึกข้อมูลบริษัทเรียบร้อย ใบแจ้งที่เป็นฉบับร่างอยู่ต้องกด "คำนวณใหม่" เพื่อใช้ข้อมูลนี้',
  };
}
