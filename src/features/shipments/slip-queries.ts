import "server-only";

import { z } from "zod";

import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { uuid } from "@/lib/zod-helpers";

// The data of the printable shipment slips (ใบปะหน้า): one slip per waiting shipment, scanned at
// the dispatch table (step 1 of /shipments/scan). No money anywhere.

export const MAX_SLIPS = 200;

export type SlipShipment = {
  issueId: string;
  issueNo: string;
  createdAt: string;
  customerCode: string;
  customerName: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientAddress: string;
  recipientPostcode: string | null;
  activityRef: string | null;
  items: { sku: string; name: string; qtyEa: number }[];
};

export type SlipSelection =
  | { kind: "ids"; ids: string[] }
  // Every waiting shipment, optionally of one customer and a Bangkok creation-date range.
  | {
      kind: "pending";
      customerId: string | null;
      from: string | null;
      to: string | null;
    };

// "id=a&id=b" from the checkboxes of the list, or one "ids=a,b" value.
export function parseSlipIds(
  id: string | string[] | undefined,
  ids: string | string[] | undefined,
): string[] {
  const raw = [
    ...(Array.isArray(id) ? id : id ? [id] : []),
    ...(typeof ids === "string" ? ids.split(",") : []),
  ];
  const valid = raw
    .map((value) => value.trim())
    .filter((value) => uuid.safeParse(value).success);
  return [...new Set(valid)].slice(0, MAX_SLIPS);
}

const ymd = /^\d{4}-\d{2}-\d{2}$/;

export function bangkokStart(day: string): string {
  return new Date(`${day}T00:00:00+07:00`).toISOString();
}

export function bangkokNextDayStart(day: string): string {
  return new Date(
    new Date(`${day}T00:00:00+07:00`).getTime() + 24 * 60 * 60 * 1000,
  ).toISOString();
}

const rowSchema = z.object({
  id: z.string(),
  issue_no: z.string(),
  created_at: z.string(),
  recipient_name: z.string(),
  recipient_phone: z.string().nullable(),
  recipient_address: z.string(),
  recipient_postcode: z.string().nullable(),
  activity_ref: z.string().nullable(),
  customers: z.object({ code: z.string(), name: z.string() }).nullable(),
});

// Slips for the chosen shipments, oldest first. Cancelled, delivered and returned shipments are
// left out: a slip is for a parcel that is still to be handed over (waiting, or shipped to be
// corrected). null = could not be read.
export async function loadSlips(
  selection: SlipSelection,
): Promise<{ slips: SlipShipment[]; truncated: boolean } | null> {
  const supabase = await createGuardedClient(["admin", "staff"]);
  let query = supabase
    .from("outbound_issues")
    .select(
      "id, issue_no, created_at, recipient_name, recipient_phone, recipient_address, recipient_postcode, activity_ref, customers(code, name)",
    )
    .not("recipient_name", "is", null)
    .order("created_at", { ascending: true })
    .order("issue_no", { ascending: true })
    .limit(MAX_SLIPS + 1);
  if (selection.kind === "ids") {
    if (selection.ids.length === 0) return { slips: [], truncated: false };
    query = query
      .in("id", selection.ids)
      .in("delivery_status", ["pending", "shipped"]);
  } else {
    query = query.eq("delivery_status", "pending");
    if (selection.customerId) {
      query = query.eq("customer_id", selection.customerId);
    }
    if (selection.from && ymd.test(selection.from)) {
      query = query.gte("created_at", bangkokStart(selection.from));
    }
    if (selection.to && ymd.test(selection.to)) {
      query = query.lt("created_at", bangkokNextDayStart(selection.to));
    }
  }
  const { data, error } = await query;
  if (error) {
    logger.error("shipments.slips_failed", error);
    return null;
  }
  const rows = (data ?? []).flatMap((row) => {
    const parsed = rowSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const truncated = rows.length > MAX_SLIPS;
  const page = rows.slice(0, MAX_SLIPS);
  if (page.length === 0) return { slips: [], truncated };

  const { data: movements, error: movementError } = await supabase
    .from("stock_movements")
    .select("reference_id, qty_change, products(id, sku, name)")
    .eq("reference_type", "outbound_issue")
    .lt("qty_change", 0)
    .in(
      "reference_id",
      page.map((row) => row.id),
    )
    .limit(10000);
  if (movementError) {
    logger.error("shipments.slip_items_failed", movementError);
    return null;
  }
  const itemsOf = new Map<
    string,
    Map<string, { sku: string; name: string; qtyEa: number }>
  >();
  for (const movement of movements ?? []) {
    const product = movement.products;
    if (!product || !movement.reference_id) continue;
    const perIssue = itemsOf.get(movement.reference_id) ?? new Map();
    const item = perIssue.get(product.id);
    if (item) item.qtyEa += Math.abs(movement.qty_change);
    else {
      perIssue.set(product.id, {
        sku: product.sku,
        name: product.name,
        qtyEa: Math.abs(movement.qty_change),
      });
    }
    itemsOf.set(movement.reference_id, perIssue);
  }

  return {
    slips: page.map((row) => ({
      issueId: row.id,
      issueNo: row.issue_no,
      createdAt: row.created_at,
      customerCode: row.customers?.code ?? "",
      customerName: row.customers?.name ?? "",
      recipientName: row.recipient_name,
      recipientPhone: row.recipient_phone,
      recipientAddress: row.recipient_address,
      recipientPostcode: row.recipient_postcode,
      activityRef: row.activity_ref,
      items: [...(itemsOf.get(row.id)?.values() ?? [])].sort((a, b) =>
        a.sku.localeCompare(b.sku),
      ),
    })),
    truncated,
  };
}
