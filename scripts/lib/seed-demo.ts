import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import { readTestEnv } from "./env-file";

// Demo documents for BRAND-DEMO (docs/phase-2 B8). Everything goes through the real stock RPCs as
// the seed staff user, so the ledger, the document numbers and the audit trail are real. All
// names are fictional. The seed runs only once: when the first demo invoice already exists it
// does nothing, so `npm run seed:dev` stays safe to repeat.

type Args = Record<string, unknown>;

export function addDays(days: number): string {
  const now = new Date(Date.now() + 7 * 3_600_000);
  now.setUTCDate(now.getUTCDate() + days);
  return now.toISOString().slice(0, 10);
}

export async function staffClient(): Promise<SupabaseClient> {
  const env = readTestEnv();
  const email = env.E2E_STAFF_EMAIL;
  const password = env.E2E_STAFF_PASSWORD;
  if (!email || !password) throw new Error("seed staff credentials missing");
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error("seed staff sign-in failed");
  return client;
}

export async function call<T>(
  client: SupabaseClient,
  name: string,
  args: Args,
): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    throw new Error(
      `${name} failed: ${error.message}${error.details ? ` (${error.details})` : ""}`,
    );
  }
  return data as T;
}

export async function seedDemoDocuments(
  db: pg.Client,
  customerId: string,
): Promise<boolean> {
  const exists = async (invoice: string) =>
    ((
      await db.query(
        "select 1 from public.inbound_receipts where customer_id = $1 and supplier_invoice_no = $2",
        [customerId, invoice],
      )
    ).rowCount ?? 0) > 0;
  const closedDone = await exists("INV-DEMO-0001");
  const openDone = await exists("INV-DEMO-0004");
  if (closedDone && openDone) return false;

  const client = await staffClient();

  const warehouse = await db.query<{ id: string }>(
    "select id from public.warehouses where code = 'WH1'",
  );
  const warehouseId = warehouse.rows[0]?.id;
  if (!warehouseId) throw new Error("warehouse WH1 missing");

  const locations: Record<string, string> = {};
  for (const row of (
    await db.query<{ id: string; code: string }>(
      "select id, code from public.locations where warehouse_id = $1",
      [warehouseId],
    )
  ).rows) {
    locations[row.code] = row.id;
  }
  const products: Record<string, string> = {};
  for (const row of (
    await db.query<{ id: string; sku: string }>(
      "select id, sku from public.products where customer_id = $1",
      [customerId],
    )
  ).rows) {
    products[row.sku] = row.id;
  }
  const loc = (code: string) => locations[code] as string;
  const prod = (sku: string) => products[sku] as string;

  async function receive(
    receiptId: string,
    sku: string,
    qty: number,
    lotNo: string,
    expiry: string,
    location: string,
  ) {
    await call(client, "receive_stock", {
      p_receipt_id: receiptId,
      p_product_id: prod(sku),
      p_location_id: loc(location),
      p_qty: qty,
      p_uom: "CS",
      p_lot_no: lotNo,
      p_expiry_date: expiry,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
  }

  async function newReceipt(invoice: string, activity: string, date: string) {
    const created = await call<{ id: string }>(
      client,
      "create_inbound_receipt",
      {
        p_customer_id: customerId,
        p_warehouse_id: warehouseId,
        p_supplier_invoice_no: invoice,
        p_activity_ref: activity,
        p_received_date: date,
        p_note: null,
        p_idempotency_key: randomUUID(),
      },
    );
    return created.id;
  }

  async function expected(receiptId: string, lines: Args[]) {
    await call(client, "set_receipt_expected", {
      p_receipt_id: receiptId,
      p_lines: lines,
      p_idempotency_key: randomUUID(),
    });
  }

  async function close(receiptId: string, note: string | null) {
    await call(client, "close_inbound_receipt", {
      p_receipt_id: receiptId,
      p_discrepancy_note: note,
      p_idempotency_key: randomUUID(),
    });
  }

  if (!closedDone) {
    // ---- receipts -------------------------------------------------------------------------------
    const r1 = await newReceipt("INV-DEMO-0001", "Pet Expo 2026", addDays(-9));
    await expected(r1, [
      {
        sku: "90010001",
        qty: 20,
        uom: "CS",
        lot_no: "SMP-2026-10",
        expiry_date: "2027-10-31",
      },
      {
        sku: "90010002",
        qty: 10,
        uom: "CS",
        lot_no: "SMP-2026-10",
        expiry_date: "2027-10-31",
      },
      {
        sku: "90020001",
        qty: 15,
        uom: "CS",
        lot_no: "WET-2026-08",
        expiry_date: addDays(20),
      },
    ]);
    await receive(r1, "90010001", 20, "SMP-2026-10", "2027-10-31", "A-01-01");
    await receive(r1, "90010002", 10, "SMP-2026-10", "2027-10-31", "A-01-02");
    await receive(r1, "90020001", 15, "WET-2026-08", addDays(20), "A-01-03");
    await close(r1, null);

    const r2 = await newReceipt(
      "INV-DEMO-0002",
      "KOL Review ต.ค.",
      addDays(-6),
    );
    await expected(r2, [
      {
        sku: "90030001",
        qty: 30,
        uom: "CS",
        lot_no: "SNK-2026-09",
        expiry_date: addDays(90),
      },
      {
        sku: "90030002",
        qty: 20,
        uom: "CS",
        lot_no: "SNK-2026-09",
        expiry_date: addDays(120),
      },
    ]);
    await receive(r2, "90030001", 30, "SNK-2026-09", addDays(90), "A-02-01");
    await receive(r2, "90030002", 18, "SNK-2026-09", addDays(120), "A-02-02");
    await close(r2, "ขาด 2 ลัง (90030002) ผู้ผลิตแจ้งว่าจะส่งตามมา");

    const r3 = await newReceipt(
      "INV-DEMO-0003",
      "Online Sampling Q4",
      addDays(-3),
    );
    await receive(r3, "90040001", 8, "DOG-2026-03", addDays(200), "A-02-03");
    await receive(r3, "90050001", 5, "SUP-2025-11", addDays(-10), "A-01-03");
    await receive(r3, "90020002", 6, "WET-2026-06", addDays(12), "A-01-03");
    await close(r3, null);

    // ---- goods issues (FEFO: the server allocates) ---------------------------------------------
    async function newIssue(doc: string, activity: string, shipTo: string) {
      const created = await call<{ id: string }>(
        client,
        "create_outbound_issue",
        {
          p_customer_id: customerId,
          p_warehouse_id: warehouseId,
          p_delivery_doc_no: doc,
          p_activity_ref: activity,
          p_ship_to: shipTo,
          p_delivered_date: null,
          p_note: null,
          p_idempotency_key: randomUUID(),
        },
      );
      return created.id;
    }
    async function issue(
      issueId: string,
      sku: string,
      qty: number,
      uom: string | null,
    ) {
      await call(client, "issue_stock", {
        p_issue_id: issueId,
        p_product_id: prod(sku),
        p_qty: qty,
        p_uom: uom,
        p_allocations: null,
        p_override_reason: null,
        p_idempotency_key: randomUUID(),
      });
    }
    async function closeIssue(issueId: string, date: string) {
      await call(client, "close_outbound_issue", {
        p_issue_id: issueId,
        p_delivered_date: date,
        p_delivery_doc_no: null,
        p_idempotency_key: randomUUID(),
      });
    }

    const g1 = await newIssue(
      "DO-DEMO-0001",
      "Pet Expo 2026",
      "Booth Pet Expo ฮอลล์ 5",
    );
    await issue(g1, "90010001", 100, null);
    await issue(g1, "90020001", 6, "CS");
    await closeIssue(g1, addDays(-7));

    const g2 = await newIssue(
      "DO-DEMO-0002",
      "KOL Review ต.ค.",
      "สตูดิโอ KOL กรุงเทพฯ",
    );
    await issue(g2, "90030001", 5, "CS");
    await issue(g2, "90010002", 2, "CS");
    await closeIssue(g2, addDays(-4));

    const g3 = await newIssue(
      "DO-DEMO-0003",
      "Online Sampling Q4",
      "จุดรวมของแจกตัวอย่าง",
    );
    await issue(g3, "90020002", 2, "CS");
    await issue(g3, "90040001", 24, null);
    await closeIssue(g3, addDays(-1));

    // ---- one move and one damaged adjustment ----------------------------------------------------
    const lot = await db.query<{ id: string }>(
      "select id from public.lots where product_id = $1 and lot_no = 'SMP-2026-10'",
      [prod("90010002")],
    );
    await call(client, "transfer_stock", {
      p_product_id: prod("90010002"),
      p_lot_id: lot.rows[0]?.id,
      p_from_location_id: loc("A-01-02"),
      p_to_location_id: loc("A-02-01"),
      p_qty: 24,
      p_idempotency_key: randomUUID(),
    });
    const lot1 = await db.query<{ id: string }>(
      "select id from public.lots where product_id = $1 and lot_no = 'SMP-2026-10'",
      [prod("90010001")],
    );
    await call(client, "adjust_stock", {
      p_product_id: prod("90010001"),
      p_location_id: loc("A-01-01"),
      p_lot_id: lot1.rows[0]?.id,
      p_qty_change: -6,
      p_reason_code: "damaged",
      p_reason_note: "กล่องบุบจากการขนส่ง",
      p_idempotency_key: randomUUID(),
    });
  }

  // ---- documents left open, so the demo can start from them ----------------------------------
  if (!openDone) {
    const r4 = await newReceipt("INV-DEMO-0004", "Pet Expo 2026", addDays(0));
    await expected(r4, [
      {
        sku: "90040002",
        qty: 4,
        uom: "CS",
        lot_no: "DOG-2026-04",
        expiry_date: addDays(300),
      },
      {
        sku: "90010003",
        qty: 10,
        uom: "CS",
        lot_no: "SMP-2026-10",
        expiry_date: "2027-10-31",
      },
    ]);
    await call(client, "create_outbound_issue", {
      p_customer_id: customerId,
      p_warehouse_id: warehouseId,
      p_delivery_doc_no: null,
      p_activity_ref: "Pet Expo 2026",
      p_ship_to: "Booth Pet Expo ฮอลล์ 5",
      p_delivered_date: null,
      p_note: "ใบเบิกตัวอย่างที่ยังเปิดอยู่",
      p_idempotency_key: randomUUID(),
    });
  }
  return true;
}
