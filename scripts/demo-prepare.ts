import "./lib/load-env";

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { withAppSettings } from "./lib/app-settings";
import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";
import {
  prepareDemoCount,
  seedAgedStock,
  seedBillingHistory,
} from "./lib/seed-billing";
import { addDays, applyDemoCosts, call, staffClient } from "./lib/seed-demo";
import { createFreshDemoOrder } from "./lib/seed-orders";

// Gets the dev database ready for a rehearsal or the real demo (docs/phase-3 B7, docs/DEMO.md).
// Safe to run again and again:
//  * runs `npm run seed:dev` first (itself idempotent) so the demo customer, products and users exist;
//  * makes sure the low-stock demo product has a reorder point and enough stock, so the alert can
//    be shown again (a top-up RECEIPT through the real RPC; the ledger is never edited or deleted);
//  * creates a FRESH open receipt with an invoice list (new INV-DEMO-... number), a FRESH open
//    issue and a FRESH order waiting to be picked (DEMO-... number), so every rehearsal starts
//    clean;
//  * (Phase 5) adds last month's activity (orders, an issue, a return, dated last month) so there is an
//    invoice to make, three old products for the aging report, and a FRESH blind stock count
//    (earlier demo counts that are still open are cancelled first);
//  * prints the document numbers and the material codes to scan.
// Everything goes through the real stock RPCs as the seed staff user.

assertDevEnvironment();

const LOW_STOCK_SKU = "90040001";
const LOW_STOCK_REORDER_POINT = 60;
const LOW_STOCK_REFILL_TO = 72;

type Row = Record<string, unknown>;

async function prepare() {
  console.log("1/7 Checking the seed data (npm run seed:dev)...");
  const seed = spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "scripts/seed-dev.ts"],
    {
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  if (seed.status !== 0) throw new Error("seed:dev failed");

  const db = await connectDb();
  try {
    const customer = (
      await db.query<{ id: string }>(
        "select id from public.customers where code = 'BRAND-DEMO'",
      )
    ).rows[0];
    const warehouse = (
      await db.query<{ id: string }>(
        "select id from public.warehouses where code = 'WH1'",
      )
    ).rows[0];
    if (!customer || !warehouse)
      throw new Error("demo customer or warehouse missing");

    // Standard costs for the demo products, and a value for old demo stock without one.
    await applyDemoCosts(db, customer.id);
    const client = await staffClient();

    // ---- the low-stock demo product ---------------------------------------------------------
    console.log("2/7 Re-arming the low-stock alert...");
    await db.query(
      "update public.products set reorder_point = $2 where customer_id = $1 and sku = $3",
      [customer.id, LOW_STOCK_REORDER_POINT, LOW_STOCK_SKU],
    );
    const product = (
      await db.query<{ id: string; sellable: string }>(
        `select p.id,
                coalesce((select sum(sl.on_hand) from public.stock_levels sl
                            join public.locations l on l.id = sl.location_id
                           where sl.product_id = p.id and l.kind in ('storage', 'receiving')), 0)::text as sellable
           from public.products p where p.customer_id = $1 and p.sku = $2`,
        [customer.id, LOW_STOCK_SKU],
      )
    ).rows[0];
    if (!product) throw new Error(`product ${LOW_STOCK_SKU} missing`);
    const sellable = Number(product.sellable);
    if (sellable < LOW_STOCK_REFILL_TO) {
      const lot = (
        await db.query<{ lot_no: string; expiry_date: string }>(
          `select l.lot_no, to_char(l.expiry_date, 'YYYY-MM-DD') as expiry_date
             from public.lots l where l.product_id = $1 order by l.expiry_date desc limit 1`,
          [product.id],
        )
      ).rows[0];
      const location = (
        await db.query<{ id: string }>(
          "select id from public.locations where warehouse_id = $1 and code = 'A-02-03'",
          [warehouse.id],
        )
      ).rows[0];
      if (!lot || !location) throw new Error("demo lot or location missing");
      const topUp = await call<{ id: string }>(
        client,
        "create_inbound_receipt",
        {
          p_customer_id: customer.id,
          p_warehouse_id: warehouse.id,
          p_supplier_invoice_no: `INV-DEMO-TOPUP-${Date.now().toString(36).toUpperCase()}`,
          p_activity_ref: "Demo top-up",
          p_received_date: addDays(0),
          p_note: "Refill for the low-stock demo",
          p_idempotency_key: randomUUID(),
        },
      );
      await call(client, "receive_stock", {
        p_receipt_id: topUp.id,
        p_product_id: product.id,
        p_location_id: location.id,
        p_qty: LOW_STOCK_REFILL_TO - sellable,
        p_uom: null,
        p_lot_no: lot.lot_no,
        p_expiry_date: lot.expiry_date,
        p_note: null,
        p_idempotency_key: randomUUID(),
      });
      await call(client, "close_inbound_receipt", {
        p_receipt_id: topUp.id,
        p_discrepancy_note: null,
        p_idempotency_key: randomUUID(),
      });
    }

    // ---- a fresh open receipt with an invoice list ----------------------------------------------
    console.log("3/7 Creating a fresh receipt and a fresh issue...");
    const day = new Date(Date.now() + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10)
      .replaceAll("-", "");
    const count = Number(
      (
        await db.query<{ n: string }>(
          "select count(*)::text as n from public.inbound_receipts where customer_id = $1 and supplier_invoice_no like $2",
          [customer.id, `INV-DEMO-${day}-%`],
        )
      ).rows[0]?.n ?? "0",
    );
    const invoice = `INV-DEMO-${day}-${String(count + 1).padStart(2, "0")}`;
    const receipt = await call<Row>(client, "create_inbound_receipt", {
      p_customer_id: customer.id,
      p_warehouse_id: warehouse.id,
      p_supplier_invoice_no: invoice,
      p_activity_ref: "Pet Expo 2026",
      p_received_date: addDays(0),
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
    await call(client, "set_receipt_expected", {
      p_receipt_id: receipt.id,
      p_lines: [
        {
          sku: "90010003",
          qty: 10,
          uom: "CS",
          lot_no: "SMP-2026-10",
          expiry_date: "2027-10-31",
          // 810 per CS of 6 = 135 per EA: not the standard cost of 130
          unit_cost: 810,
          cost_uom: "CS",
        },
        {
          sku: "90020003",
          qty: 6,
          uom: "CS",
          lot_no: "WET-2026-11",
          expiry_date: addDays(240),
          // 360 per CS of 36 = 10 per EA (the standard cost)
          unit_cost: 360,
          cost_uom: "CS",
        },
      ],
      p_idempotency_key: randomUUID(),
    });

    // ---- a fresh open issue (no delivery document or date yet) ---------------------------------
    const issue = await call<Row>(client, "create_outbound_issue", {
      p_customer_id: customer.id,
      p_warehouse_id: warehouse.id,
      p_delivery_doc_no: null,
      p_activity_ref: "Pet Expo 2026",
      p_ship_to: "Booth Pet Expo ฮอลล์ 5",
      p_delivered_date: null,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });

    const receiptNo = (
      await db.query<{ receipt_no: string }>(
        "select receipt_no from public.inbound_receipts where id = $1",
        [receipt.id],
      )
    ).rows[0]?.receipt_no;
    const issueNo = (
      await db.query<{ issue_no: string }>(
        "select issue_no from public.outbound_issues where id = $1",
        [issue.id],
      )
    ).rows[0]?.issue_no;

    // ---- a fresh order to pick live (Phase 4) -------------------------------------------------
    const orderSuffix = `${day}-${String(count + 1).padStart(2, "0")}-${Date.now().toString(36).slice(-3).toUpperCase()}`;
    const demoOrder = await createFreshDemoOrder(db, orderSuffix);

    console.log("4/7 Last month's activity for the invoice demo...");
    const history = await seedBillingHistory(db);
    console.log(
      history.created
        ? `    created: 6 shipped orders, 1 goods issue and 1 return dated ${history.month}`
        : `    already there for ${history.month}`,
    );
    console.log("5/7 Old stock for the aging report...");
    const aged = await seedAgedStock(db);
    console.log(aged ? "    created 3 old products" : "    already there");
    console.log("6/7 A fresh blind stock count...");
    const demoCount = await prepareDemoCount(db);

    console.log("7/7 Ready.\n");
    console.log("DEMO DOCUMENTS (customer BRAND-DEMO, warehouse WH1)");
    console.log(
      `  Receipt  ${receiptNo}   invoice ${invoice}   /receiving/${String(receipt.id)}`,
    );
    console.log(
      "    Invoice list: 90010003 x 10 CS (lot SMP-2026-10) and 90020003 x 6 CS (lot WET-2026-11)",
    );
    console.log(
      "    Scan 90010003, enter 10 CS (matches). Scan 90020003, enter only 4 CS: the line is short.",
    );
    console.log(`  Issue    ${issueNo}   /issues/${String(issue.id)}`);
    console.log(
      "    Scan 90020002 and issue 1 CS (FEFO suggests the lot that expires first).",
    );
    console.log(
      `    Scan ${LOW_STOCK_SKU} and issue 2 CS (24 EA): stock falls from ${LOW_STOCK_REFILL_TO} to ${LOW_STOCK_REFILL_TO - 24}, below its reorder point of ${LOW_STOCK_REORDER_POINT}, so the bell shows a low-stock alert.`,
    );
    console.log(
      `  Order    ${demoOrder.orderNo}   /orders/${demoOrder.id}   QR ${demoOrder.qrCode}`,
    );
    console.log(
      "    Pick it live: open the order, press เริ่มหยิบ, scan a location, then scan 90010001 (3 EA) and 90020002 (6 EA).",
    );
    console.log(
      "    Scan a wrong product (for example 90030001): the screen buzzes and says it is not on the order.",
    );
    console.log(
      `  Count    ${demoCount.countNo}   /counts/${demoCount.id}/scan   (blind, open)`,
    );
    console.log(
      "    Count it live: scan a location, then the product, type what you see. Count ONE LESS on the first line to make a difference.",
    );
    for (const line of demoCount.lines) {
      console.log(
        `      ${line.sku}  at ${line.location}${line.lot ? ` lot ${line.lot}` : ""}: the system holds ${line.system}`,
      );
    }
    console.log(
      `  Invoice  /admin/billing   (month ${history.month}: generate the draft for BRAND-DEMO, then finalize)`,
    );
    console.log(
      "\nLogins are in .env.test.local (staff@ and brand@ seed users). Never share that file.",
    );
  } finally {
    await db.end();
  }
}

// The demo needs receiving by invoice and lots. The owner may have switched them off under
// /admin/settings: they are on while this runs and put back afterwards. The serial switches are
// never touched (serial numbers are off system-wide, owner decision 2026-10-13).
const DEMO_SWITCHES = {
  feature_lots: true,
  feature_invoice_receiving: true,
  // pack sizes (cases) are used by the demo documents; the others are switched on with them so the
  // demo screens show everything
  feature_orders: true,
  feature_counts: true,
  feature_billing: true,
  feature_pack_sizes: true,
  feature_advanced_tools: true,
};

async function main() {
  const db = await connectDb();
  try {
    await withAppSettings(db, DEMO_SWITCHES, prepare);
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `demo:prepare failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
