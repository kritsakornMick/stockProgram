import { randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";
import type pg from "pg";

import { connectDb } from "../../scripts/lib/db";
import { assertNoForeignStock } from "../../scripts/lib/foreign-stock";
import { readTestEnv } from "../../scripts/lib/env-file";
import { rpc, type RpcInput } from "../../src/lib/supabase/rpc";
import type { Database } from "../../src/types/database";

// Support for the concurrency tests (docs/STANDARDS.md §8): real parallel RPC calls against the
// dev project as the seeded staff user. Fixtures are created with a direct database connection
// and named TEST-CONC-..., so cleanup can never touch anything else.

export type Test = { name: string; run: () => Promise<void> };
export const registry: Test[] = [];

export function defineTest(name: string, run: () => Promise<void>): void {
  registry.push({ name, run });
}

export type Client = SupabaseClient<Database>;

export async function staffClient(): Promise<Client> {
  const env = readTestEnv();
  const email = env.E2E_STAFF_EMAIL;
  const password = env.E2E_STAFF_PASSWORD;
  if (!email || !password) {
    throw new Error("Missing seed staff credentials: run `npm run seed:dev`.");
  }
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error("Seed staff sign-in failed.");
  return client;
}

let cachedAdmin: Client | null = null;

// The seeded admin with a verified second step (aal2): count approvals and billing need it. The
// session is made once per run (a TOTP code can be used once) and shared by the tests.
export async function adminClient(): Promise<Client> {
  if (cachedAdmin) return cachedAdmin;
  const env = readTestEnv();
  const email = env.E2E_ADMIN_EMAIL;
  const password = env.E2E_ADMIN_PASSWORD;
  const secret = env.E2E_ADMIN_TOTP_SECRET;
  if (!email || !password || !secret) {
    throw new Error("Missing seed admin credentials: run `npm run seed:dev`.");
  }
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw new Error("Seed admin sign-in failed.");
  const factors = await client.auth.mfa.listFactors();
  const factor = factors.data?.totp.find((item) => item.status === "verified");
  if (!factor) throw new Error("The seed admin has no verified TOTP factor.");
  const challenge = await client.auth.mfa.challenge({ factorId: factor.id });
  if (challenge.error) throw new Error("Seed admin MFA challenge failed.");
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
  if (verified.error) throw new Error("Seed admin MFA verification failed.");
  cachedAdmin = client;
  return client;
}

export type RpcOutcome = {
  ok: boolean;
  code: string | null;
  data: unknown;
};

// Calls an RPC and reduces the result to ok / the application error code.
export async function call<T extends keyof Database["public"]["Functions"]>(
  client: Client,
  name: T,
  args: RpcInput<T>,
): Promise<RpcOutcome> {
  const { data, error } = await rpc(client, name, args);
  if (error) {
    // The SQLSTATE is kept for non-application errors (for example 40P01 for a deadlock).
    const code = /^[A-Z][A-Z_]+$/.test(error.message)
      ? error.message
      : (error.code ?? error.message);
    return { ok: false, code, data: null };
  }
  return { ok: true, code: null, data };
}

export function tally(outcomes: RpcOutcome[]): {
  ok: number;
  failures: Record<string, number>;
} {
  const failures: Record<string, number> = {};
  let ok = 0;
  for (const outcome of outcomes) {
    if (outcome.ok) ok += 1;
    else
      failures[outcome.code ?? "?"] = (failures[outcome.code ?? "?"] ?? 0) + 1;
  }
  return { ok, failures };
}

let counter = 0;
const RUN_TAG = Date.now().toString(36).toUpperCase().slice(-6);

export type Fixture = {
  db: pg.Client;
  customerId: string;
  warehouseId: string;
  receivingId: string;
  s1: string;
  s2: string;
  cleanup: () => Promise<void>;
};

async function one<T extends Record<string, unknown>>(
  db: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<T> {
  const result = await db.query<T>(text, values);
  const row = result.rows[0];
  if (!row) throw new Error("expected a row");
  return row;
}

export async function createFixture(): Promise<Fixture> {
  const db = await connectDb();
  counter += 1;
  const tag = `${RUN_TAG}${counter}`;
  const customer = await one<{ id: string }>(
    db,
    "insert into public.customers (code, name) values ($1, 'Concurrency test') returning id",
    [`TEST-CONC-${tag}`],
  );
  const warehouse = await one<{ id: string }>(
    db,
    "insert into public.warehouses (code, name) values ($1, 'Concurrency test') returning id",
    [`TC-${tag}`],
  );
  const receiving = await one<{ id: string }>(
    db,
    "select id from public.locations where warehouse_id = $1 and kind = 'receiving'",
    [warehouse.id],
  );
  const s1 = await one<{ id: string }>(
    db,
    "insert into public.locations (warehouse_id, code) values ($1, 'S1') returning id",
    [warehouse.id],
  );
  const s2 = await one<{ id: string }>(
    db,
    "insert into public.locations (warehouse_id, code) values ($1, 'S2') returning id",
    [warehouse.id],
  );

  return {
    db,
    customerId: customer.id,
    warehouseId: warehouse.id,
    receivingId: receiving.id,
    s1: s1.id,
    s2: s2.id,
    cleanup: async () => {
      try {
        await removeFixture(db, customer.id, warehouse.id);
      } finally {
        await db.end();
      }
    },
  };
}

// Deletes everything one fixture created. The ledger is immutable by trigger, so the delete runs
// with triggers off for this one transaction (session_replication_role); only rows of a
// TEST-CONC-... customer are touched.
async function removeFixture(
  db: pg.Client,
  customerId: string,
  warehouseId: string,
): Promise<void> {
  await db.query("begin");
  try {
    await db.query("set local session_replication_role = replica");
    // Triggers are off for this transaction: refuse to delete the warehouse if a product that is
    // not one of this fixture's products has stock or history in it (Phase 2 review MINOR-3).
    await assertNoForeignStock(
      db,
      "select id from public.warehouses where id = $2 and code like 'TC-%'",
      "select id from public.products where customer_id = $1",
      [customerId, warehouseId],
    );
    const products =
      "(select id from public.products where customer_id = $1 and exists (select 1 from public.customers c where c.id = $1 and c.code like 'TEST-CONC-%'))";
    // Orders and returns of this fixture (they point at the ledger, so they go first).
    const orders = "(select id from public.orders where customer_id = $1)";
    await db.query(
      `delete from public.order_pick_serials where order_pick_id in (select op.id from public.order_picks op join public.order_items oi on oi.id = op.order_item_id where oi.order_id in ${orders})`,
      [customerId],
    );
    await db.query(
      `delete from public.order_picks where order_item_id in (select id from public.order_items where order_id in ${orders})`,
      [customerId],
    );
    await db.query(
      "delete from public.return_items where return_id in (select id from public.returns where customer_id = $1)",
      [customerId],
    );
    await db.query("delete from public.returns where customer_id = $1", [
      customerId,
    ]);
    await db.query(
      `delete from public.serial_events where order_id in ${orders}`,
      [customerId],
    );
    await db.query(
      `update public.serials set order_id = null where order_id in ${orders}`,
      [customerId],
    );
    await db.query(
      `delete from public.order_items where order_id in ${orders}`,
      [customerId],
    );
    await db.query("delete from public.orders where customer_id = $1", [
      customerId,
    ]);
    // Stock counts of the fixture warehouse, and the invoices and rate cards of the customer
    // (they point at the ledger, the products and the customer).
    const counts =
      "(select id from public.stock_counts where warehouse_id = $2 and $1::uuid is not null)";
    await db.query(
      `delete from public.stock_count_lines where count_id in ${counts}`,
      [customerId, warehouseId],
    );
    await db.query(
      `delete from public.stock_count_locations where count_id in ${counts}`,
      [customerId, warehouseId],
    );
    await db.query(
      "delete from public.stock_counts where warehouse_id = $2 and $1::uuid is not null",
      [customerId, warehouseId],
    );
    const invoices = "(select id from public.invoices where customer_id = $1)";
    await db.query(
      `delete from public.invoice_lines where invoice_id in ${invoices}`,
      [customerId],
    );
    await db.query(
      `delete from public.invoice_adjustments where invoice_id in ${invoices}`,
      [customerId],
    );
    await db.query("delete from public.invoices where customer_id = $1", [
      customerId,
    ]);
    await db.query(
      "delete from public.rate_card_lines where rate_card_id in (select id from public.rate_cards where customer_id = $1)",
      [customerId],
    );
    await db.query("delete from public.rate_cards where customer_id = $1", [
      customerId,
    ]);
    await db.query(
      `delete from public.serial_events where serial_id in (select id from public.serials where product_id in ${products})`,
      [customerId],
    );
    await db.query(
      `delete from public.serials where product_id in ${products}`,
      [customerId],
    );
    await db.query(
      `delete from public.stock_movements where product_id in ${products}`,
      [customerId],
    );
    await db.query(
      `delete from public.cost_revaluations where product_id in ${products}`,
      [customerId],
    );
    await db.query(
      `delete from public.cost_pools where product_id in ${products}`,
      [customerId],
    );
    await db.query(
      `delete from public.stock_levels where product_id in ${products}`,
      [customerId],
    );
    await db.query(
      "delete from public.inbound_receipt_expected where receipt_id in (select id from public.inbound_receipts where customer_id = $1)",
      [customerId],
    );
    await db.query(
      "delete from public.inbound_receipts where customer_id = $1",
      [customerId],
    );
    await db.query(
      "delete from public.outbound_issues where customer_id = $1",
      [customerId],
    );
    await db.query(`delete from public.lots where product_id in ${products}`, [
      customerId,
    ]);
    await db.query(
      `delete from public.product_uoms where product_id in ${products}`,
      [customerId],
    );
    await db.query("delete from public.products where customer_id = $1", [
      customerId,
    ]);
    await db.query("delete from public.locations where warehouse_id = $1", [
      warehouseId,
    ]);
    await db.query(
      "delete from public.warehouses where id = $1 and code like 'TC-%'",
      [warehouseId],
    );
    await db.query(
      "delete from public.customers where id = $1 and code like 'TEST-CONC-%'",
      [customerId],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

// Removes fixtures left behind by an earlier run that crashed. The warehouse of a fixture has the
// same tag as its customer (TEST-CONC-<tag> and TC-<tag>).
export async function removeLeftovers(): Promise<void> {
  const db = await connectDb();
  try {
    const { rows } = await db.query<{ id: string; code: string }>(
      "select id, code from public.customers where code like 'TEST-CONC-%'",
    );
    for (const row of rows) {
      const tag = row.code.slice("TEST-CONC-".length);
      const warehouse = await db.query<{ id: string }>(
        "select id from public.warehouses where code = $1",
        [`TC-${tag}`],
      );
      await removeFixture(db, row.id, warehouse.rows[0]?.id ?? randomUUID());
    }
  } finally {
    await db.end();
  }
}

export async function createProduct(
  fx: Fixture,
  sku: string,
  options: { lots?: boolean; caseQty?: number } = {},
): Promise<string> {
  const lots = options.lots ?? false;
  const product = await one<{ id: string }>(
    fx.db,
    `insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
     values ($1, $2, 'Concurrency product', $3, $3, false) returning id`,
    [fx.customerId, sku, lots],
  );
  if (options.caseQty) {
    await fx.db.query(
      "insert into public.product_uoms (product_id, uom, label, qty_per_unit) values ($1, 'CS', 'CS', $2)",
      [product.id, options.caseQty],
    );
  }
  return product.id;
}

export async function createLot(
  fx: Fixture,
  productId: string,
  lotNo: string,
  expiryDate: string,
): Promise<string> {
  const lot = await one<{ id: string }>(
    fx.db,
    "insert into public.lots (product_id, lot_no, expiry_date) values ($1, $2, $3) returning id",
    [productId, lotNo, expiryDate],
  );
  return lot.id;
}

export async function createReceipt(
  client: Client,
  fx: Fixture,
): Promise<string> {
  const { data, error } = await rpc(client, "create_inbound_receipt", {
    p_customer_id: fx.customerId,
    p_warehouse_id: fx.warehouseId,
    p_supplier_invoice_no: "INV-CONC",
    p_activity_ref: "Concurrency test",
    p_received_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  if (error) throw new Error(`create_inbound_receipt failed: ${error.message}`);
  return (data as { id: string }).id;
}

// Puts stock in through the real receiving RPC, so the ledger is real.
export async function seedStock(
  client: Client,
  receiptId: string,
  productId: string,
  locationId: string,
  qty: number,
  lot?: { lotNo: string; expiry: string },
  unitCost?: number,
  serials?: string[],
): Promise<void> {
  const { error } = await rpc(client, "receive_stock", {
    p_serials: serials,
    p_unit_cost: unitCost,
    p_receipt_id: receiptId,
    p_product_id: productId,
    p_location_id: locationId,
    p_qty: qty,
    p_uom: null,
    p_lot_no: lot?.lotNo ?? null,
    p_expiry_date: lot?.expiry ?? null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  if (error) throw new Error(`seed receive_stock failed: ${error.message}`);
}

export async function onHand(
  fx: Fixture,
  productId: string,
  locationId?: string,
  lotId?: string,
): Promise<number> {
  const { rows } = await fx.db.query<{ n: string }>(
    `select coalesce(sum(on_hand), 0)::text as n from public.stock_levels
      where product_id = $1
        and ($2::uuid is null or location_id = $2)
        and ($3::uuid is null or lot_id = $3)`,
    [productId, locationId ?? null, lotId ?? null],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function movementCount(
  fx: Fixture,
  productId: string,
): Promise<number> {
  const { rows } = await fx.db.query<{ n: string }>(
    "select count(*)::text as n from public.stock_movements where product_id = $1",
    [productId],
  );
  return Number(rows[0]?.n ?? 0);
}

// The ledger rules (same as tests.assert_ledger_consistent): per (product, location, lot) the
// movements add up to on_hand, balance_after is the running sum, and nothing is negative.
export async function assertLedger(
  fx: Fixture,
  productIds: string[],
): Promise<void> {
  const { rows: sums } = await fx.db.query<{ bad: string }>(
    `select format('%s/%s/%s ledger=%s on_hand=%s', k.product_id, k.location_id, k.lot_id, k.s, k.on_hand) as bad
       from (
         select coalesce(m.product_id, sl.product_id) as product_id,
                coalesce(m.location_id, sl.location_id) as location_id,
                coalesce(m.lot_id, sl.lot_id) as lot_id,
                coalesce(m.s, 0) as s, coalesce(sl.on_hand, 0) as on_hand
           from (select product_id, location_id, lot_id, sum(qty_change) as s
                   from public.stock_movements where product_id = any($1) group by 1, 2, 3) m
           full join (select * from public.stock_levels where product_id = any($1)) sl
             on sl.product_id = m.product_id and sl.location_id = m.location_id
            and sl.lot_id is not distinct from m.lot_id
       ) k
      where k.s <> k.on_hand or k.on_hand < 0`,
    [productIds],
  );
  if (sums.length > 0) {
    throw new Error(`ledger does not match on_hand: ${sums[0]?.bad}`);
  }
  const { rows: running } = await fx.db.query<{ bad: string }>(
    `select format('movement %s balance_after=%s running=%s', x.id, x.balance_after, x.running) as bad
       from (select id, balance_after,
                    sum(qty_change) over (partition by product_id, location_id, lot_id order by id) as running
               from public.stock_movements where product_id = any($1)) x
      where x.balance_after <> x.running`,
    [productIds],
  );
  if (running.length > 0) {
    throw new Error(`balance_after is wrong: ${running[0]?.bad}`);
  }
}

// The cost rule (same as tests.assert_cost_consistent): for every pool with a known average, the
// value in the ledger (movement value_change plus revaluations) equals qty * avg within 0.01 per
// record, and the pool quantity equals the stock on hand.
export async function assertCost(
  fx: Fixture,
  productIds: string[],
): Promise<void> {
  const { rows } = await fx.db.query<{ bad: string }>(
    `select format('pool %s/%s qty=%s on_hand=%s avg=%s ledger_value=%s', x.product_id, x.lot_id, x.qty, x.on_hand, x.avg_unit_cost, x.ledger_value) as bad
       from (
         select cp.product_id, cp.lot_id, cp.qty, cp.avg_unit_cost,
                coalesce((select sum(m.value_change) from public.stock_movements m
                           where m.product_id = cp.product_id and m.lot_id is not distinct from cp.lot_id), 0)
                + coalesce((select sum(r.value_change) from public.cost_revaluations r
                             where r.product_id = cp.product_id and r.lot_id is not distinct from cp.lot_id), 0) as ledger_value,
                (select count(*) from public.stock_movements m
                  where m.product_id = cp.product_id and m.lot_id is not distinct from cp.lot_id) as records,
                coalesce((select sum(sl.on_hand) from public.stock_levels sl
                           where sl.product_id = cp.product_id and sl.lot_id is not distinct from cp.lot_id), 0) as on_hand
           from public.cost_pools cp
          where cp.product_id = any($1) and cp.avg_unit_cost is not null
       ) x
      where abs(x.ledger_value - x.qty * x.avg_unit_cost) > 0.01 * greatest(x.records, 1)
         or x.qty <> x.on_hand`,
    [productIds],
  );
  if (rows.length > 0) {
    throw new Error(`cost is inconsistent: ${rows[0]?.bad}`);
  }
}

// The average of a pool, as text (numeric from the database).
export async function poolAvg(
  fx: Fixture,
  productId: string,
  lotId?: string,
): Promise<string | null> {
  const { rows } = await fx.db.query<{ avg: string | null }>(
    `select avg_unit_cost::text as avg from public.cost_pools
      where product_id = $1 and lot_id is not distinct from $2::uuid`,
    [productId, lotId ?? null],
  );
  return rows[0]?.avg ?? null;
}
