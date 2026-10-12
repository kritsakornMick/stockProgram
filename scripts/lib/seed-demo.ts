import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import type pg from "pg";

import { readTestEnv } from "./env-file";

// Demo documents for BRAND-DEMO (docs/phase-2 B8). Everything goes through the real stock RPCs as
// the seed staff user, so the ledger, the document numbers and the audit trail are real. All
// names are fictional. The seed runs only once: when the first demo invoice already exists it
// does nothing, so `npm run seed:dev` stays safe to repeat.

type Args = Record<string, unknown>;

// Fictional standard costs (THB per EA, 8 to 450) of the BRAND-DEMO products. 90050001 has none on
// purpose: its stock shows up as "ไม่มีต้นทุน" so the flag can be demonstrated.
export const DEMO_STANDARD_COSTS: Record<string, number | null> = {
  "90010001": 20,
  "90010002": 55,
  "90010003": 130,
  "90020001": 8,
  "90020002": 9.5,
  "90020003": 10,
  "90030001": 32,
  "90030002": 18,
  "90040001": 145,
  "90040002": 450,
  "90050001": null,
  "90050002": 210,
};

// Gives the demo products their standard costs, and values demo stock that exists without a cost
// (stock created before costs existed) at the standard cost: one cost_revaluations record per pool,
// exactly what revalue_cost_pool writes, so the ledger still adds up. Safe to run again.
export async function applyDemoCosts(
  db: pg.Client,
  customerId: string,
): Promise<number> {
  for (const [sku, cost] of Object.entries(DEMO_STANDARD_COSTS)) {
    if (cost === null) continue;
    await db.query(
      "update public.products set standard_cost = $3 where customer_id = $1 and sku = $2 and standard_cost is null",
      [customerId, sku, cost],
    );
  }
  const env = readTestEnv();
  const actor = (
    await db.query<{ id: string }>(
      "select id from auth.users where email = $1",
      [env.E2E_STAFF_EMAIL ?? ""],
    )
  ).rows[0]?.id;
  if (!actor) return 0;

  const pools = await db.query<{
    id: string;
    product_id: string;
    lot_id: string | null;
    qty: number;
    standard_cost: string;
  }>(
    `select cp.id, cp.product_id, cp.lot_id, cp.qty, p.standard_cost::text
       from public.cost_pools cp
       join public.products p on p.id = cp.product_id
      where p.customer_id = $1 and cp.avg_unit_cost is null and cp.qty > 0
        and p.standard_cost is not null`,
    [customerId],
  );
  for (const pool of pools.rows) {
    // The new value is qty x standard cost; the change is that minus what the ledger holds.
    await db.query(
      `with ledger as (
         select coalesce((select sum(m.value_change) from public.stock_movements m
                           where m.product_id = $2::uuid and m.lot_id is not distinct from $3::uuid), 0)
              + coalesce((select sum(r.value_change) from public.cost_revaluations r
                           where r.product_id = $2::uuid and r.lot_id is not distinct from $3::uuid), 0) as v
       ), ins as (
         insert into public.cost_revaluations
           (product_id, lot_id, old_avg, new_avg, qty_at_time, value_change, reason, actor_id)
         select $2::uuid, $3::uuid, null, $5::numeric, $4::integer, round($4::integer * $5::numeric, 2) - ledger.v,
                'ตั้งต้นต้นทุนของสต็อกเดโม', $6::uuid
           from ledger
       )
       update public.cost_pools set avg_unit_cost = $5::numeric, updated_at = now() where id = $1::uuid`,
      [
        pool.id,
        pool.product_id,
        pool.lot_id,
        pool.qty,
        pool.standard_cost,
        actor,
      ],
    );
  }
  return pools.rows.length;
}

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

// The seed admin with a verified second step (aal2), for the few demo steps only an admin may do
// (cancelling an old demo count). A TOTP code is made from the secret of .env.test.local.
export async function adminClient(): Promise<SupabaseClient> {
  const env = readTestEnv();
  const email = env.E2E_ADMIN_EMAIL;
  const password = env.E2E_ADMIN_PASSWORD;
  const secret = env.E2E_ADMIN_TOTP_SECRET;
  if (!email || !password || !secret) {
    throw new Error("seed admin credentials missing");
  }
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw new Error("seed admin sign-in failed");
  const factors = await client.auth.mfa.listFactors();
  const factor = factors.data?.totp.find((item) => item.status === "verified");
  if (!factor) throw new Error("the seed admin has no verified TOTP factor");
  const challenge = await client.auth.mfa.challenge({ factorId: factor.id });
  if (challenge.error) throw new Error("seed admin MFA challenge failed");
  const code = new OTPAuth.TOTP({
    secret: OTPAuth.Secret.fromBase32(secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  }).generate();
  const verified = await client.auth.mfa.verify({
    factorId: factor.id,
    challengeId: challenge.data.id,
    code,
  });
  if (verified.error) throw new Error("seed admin MFA verification failed");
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

  await applyDemoCosts(db, customerId);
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
    unitCost: number | null = null,
  ) {
    await call(client, "receive_stock", {
      p_unit_cost: unitCost,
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
    // This receipt comes in at 21.50 per EA, not at the standard cost of 20.00.
    await receive(
      r1,
      "90010001",
      20,
      "SMP-2026-10",
      "2027-10-31",
      "A-01-01",
      21.5,
    );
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
