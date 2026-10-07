import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { rpc } from "../../src/lib/supabase/rpc";
import type { Database } from "../../src/types/database";
import { adminApi, credentials, type SeedRole } from "./helpers";
import type { StockFixture } from "./stock-fixtures";

// Helpers for the realtime E2E tests (docs/phase-3 C). "Another device" is a supabase-js client
// signed in as a real user: it changes stock through the same RPCs the app uses, so the screens
// under test must follow a change they did not make themselves.

export type Api = SupabaseClient<Database>;

export async function signInApi(email: string, password: string): Promise<Api> {
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error("sign-in failed");
  return client;
}

export async function signInSeed(role: SeedRole): Promise<Api> {
  const { email, password } = credentials(role);
  return signInApi(email, password);
}

function unwrap<T>(result: {
  data: T | null;
  error: { message: string } | null;
}): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

export async function openReceipt(
  api: Api,
  fx: StockFixture,
  invoice: string,
): Promise<string> {
  const data = unwrap(
    await rpc(api, "create_inbound_receipt", {
      p_customer_id: fx.customerA.id,
      p_warehouse_id: fx.warehouse.id,
      p_supplier_invoice_no: invoice,
      p_activity_ref: null,
      p_received_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    }),
  ) as { id: string };
  return data.id;
}

export async function receiveEa(
  api: Api,
  receiptId: string,
  productId: string,
  locationId: string,
  qty: number,
): Promise<void> {
  unwrap(
    await rpc(api, "receive_stock", {
      p_receipt_id: receiptId,
      p_product_id: productId,
      p_location_id: locationId,
      p_qty: qty,
      p_uom: null,
      p_lot_no: null,
      p_expiry_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    }),
  );
}

export async function adjustEa(
  api: Api,
  productId: string,
  locationId: string,
  change: number,
): Promise<void> {
  unwrap(
    await rpc(api, "adjust_stock", {
      p_product_id: productId,
      p_location_id: locationId,
      p_lot_id: null,
      p_qty_change: change,
      p_reason_code: change > 0 ? "found" : "count_mismatch",
      p_reason_note: null,
      p_idempotency_key: randomUUID(),
    }),
  );
}

export async function issueEa(
  api: Api,
  fx: StockFixture,
  productId: string,
  qty: number,
): Promise<void> {
  const issue = unwrap(
    await rpc(api, "create_outbound_issue", {
      p_customer_id: fx.customerA.id,
      p_warehouse_id: fx.warehouse.id,
      p_delivery_doc_no: null,
      p_activity_ref: null,
      p_ship_to: null,
      p_delivered_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    }),
  ) as { id: string };
  unwrap(
    await rpc(api, "issue_stock", {
      p_issue_id: issue.id,
      p_product_id: productId,
      p_qty: qty,
      p_uom: null,
      p_allocations: null,
      p_override_reason: null,
      p_idempotency_key: randomUUID(),
    }),
  );
}

export type PortalUser = { email: string; password: string; id: string };

// A portal user for the E2E merchant (removed by the global teardown: e2e-...@seed.example.com).
export async function createPortalUser(
  fx: StockFixture,
  stamp: string,
): Promise<PortalUser> {
  const api = adminApi();
  const email = `e2e-portal-${stamp.toLowerCase()}@seed.example.com`;
  const password = `E2e-${stamp}-portal-1`;
  const created = await api.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      role: "customer",
      customer_id: fx.customerA.id,
      full_name: "ผู้ใช้พอร์ทัลทดสอบ (E2E)",
    },
  });
  if (created.error || !created.data.user) throw new Error("createUser failed");
  const { error } = await api
    .from("profiles")
    .update({ must_change_password: false })
    .eq("id", created.data.user.id);
  if (error) throw new Error("profile update failed");
  return { email, password, id: created.data.user.id };
}

export async function setReorderPoint(
  productId: string,
  reorderPoint: number,
): Promise<void> {
  const { error } = await adminApi()
    .from("products")
    .update({ reorder_point: reorderPoint })
    .eq("id", productId);
  if (error) throw new Error("reorder point update failed");
}

export async function createPlainProduct(
  fx: StockFixture,
  sku: string,
): Promise<string> {
  const { data, error } = await adminApi()
    .from("products")
    .insert({
      customer_id: fx.customerA.id,
      sku,
      name: "สินค้าทดสอบแจ้งเตือน (E2E)",
      track_lots: false,
      track_expiry: false,
      track_serial: false,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error("product insert failed");
  return (data as { id: string }).id;
}
