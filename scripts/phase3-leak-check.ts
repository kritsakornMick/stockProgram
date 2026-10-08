import "./lib/load-env";

import { randomUUID } from "node:crypto";

import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { connectDb } from "./lib/db";
import { readTestEnv } from "./lib/env-file";
import { assertDevEnvironment } from "./lib/guard";

// Leak check of Phase 3 (docs/phase-3-report.md): the staff dashboard stays open while this script
// changes stock every few seconds. It reads the dev-only channel counter and the browser console
// every 10 s. Passes when the number of realtime channels never grows and there are no console
// errors. Usage: npx tsx scripts/phase3-leak-check.ts [minutes=10]
// Needs the dev server on http://localhost:3000 and `npm run seed:dev`. It only creates and
// receives LEAK- test records in its own warehouse and removes nothing of anyone else's.

assertDevEnvironment();

const MINUTES = Number(process.argv[2] ?? "10");
const BASE = "http://localhost:3000";

async function main() {
  const env = readTestEnv();
  const email = env.E2E_STAFF_EMAIL;
  const password = env.E2E_STAFF_PASSWORD;
  if (!email || !password) throw new Error("run npm run seed:dev first");

  const api = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const signedIn = await api.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw new Error("staff sign-in failed");

  // The movements go to a product and location that belong to the demo catalogue: receive and
  // issue 1 EA of the same product, so the net stock does not change.
  const db = await connectDb();
  const tag = Date.now().toString(36).toUpperCase();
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
  const product = (
    await db.query<{ id: string }>(
      "select id from public.products where customer_id = $1 and sku = '90040002'",
      [customer?.id],
    )
  ).rows[0];
  const location = (
    await db.query<{ id: string }>(
      "select id from public.locations where warehouse_id = $1 and code = 'A-02-03'",
      [warehouse?.id],
    )
  ).rows[0];
  const lot = (
    await db.query<{ lot_no: string; expiry_date: string }>(
      `select l.lot_no, to_char(l.expiry_date, 'YYYY-MM-DD') as expiry_date
         from public.lots l where l.product_id = $1 order by l.expiry_date desc limit 1`,
      [product?.id],
    )
  ).rows[0];
  await db.end();
  if (!customer || !warehouse || !product || !location || !lot) {
    throw new Error("demo data missing: run npm run demo:prepare");
  }

  const receipt = await api.rpc("create_inbound_receipt", {
    p_customer_id: customer.id,
    p_warehouse_id: warehouse.id,
    p_supplier_invoice_no: `LEAK-${tag}`,
    p_activity_ref: "Leak check",
    p_received_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  const receiptId = (receipt.data as { id: string } | null)?.id;
  if (!receiptId) throw new Error("could not create the receipt");
  const issue = await api.rpc("create_outbound_issue", {
    p_customer_id: customer.id,
    p_warehouse_id: warehouse.id,
    p_delivery_doc_no: `LEAK-DO-${tag}`,
    p_activity_ref: "Leak check",
    p_ship_to: null,
    p_delivered_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  const issueId = (issue.data as { id: string } | null)?.id;
  if (!issueId) throw new Error("could not create the issue");

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    storageState: "tests/e2e/.auth/staff.json",
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${BASE}/dashboard`, { timeout: 90_000 });
  await page.getByTestId("dev-channel-count").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);

  const readCount = async () =>
    Number(
      await page.getByTestId("dev-channel-count").getAttribute("data-count"),
    );
  const first = await readCount();
  let max = first;
  let changes = 0;
  const end = Date.now() + MINUTES * 60_000;
  let lastSample = 0;
  console.log(`channels at start: ${first}`);

  while (Date.now() < end) {
    // one change every 5 s: receive 1 EA, then issue 1 EA
    const receive = await api.rpc("receive_stock", {
      p_receipt_id: receiptId,
      p_product_id: product.id,
      p_location_id: location.id,
      p_qty: 1,
      p_uom: null,
      p_lot_no: lot.lot_no,
      p_expiry_date: lot.expiry_date,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
    if (receive.error)
      throw new Error(`receive failed: ${receive.error.message}`);
    changes += 1;
    await page.waitForTimeout(2500);
    const out = await api.rpc("issue_stock", {
      p_issue_id: issueId,
      p_product_id: product.id,
      p_qty: 1,
      p_uom: null,
      p_allocations: null,
      p_override_reason: null,
      p_idempotency_key: randomUUID(),
    });
    if (out.error) throw new Error(`issue failed: ${out.error.message}`);
    changes += 1;
    await page.waitForTimeout(2500);

    if (Date.now() - lastSample >= 10_000) {
      lastSample = Date.now();
      const count = await readCount();
      max = Math.max(max, count);
      const updated = await page.getByTestId("live-updated").innerText();
      console.log(
        `${new Date().toISOString().slice(11, 19)} channels=${count} changes=${changes} ${updated} consoleErrors=${errors.length}`,
      );
    }
  }

  await browser.close();

  // Close the two documents so they do not stay on the dashboard as open work.
  await api.rpc("close_inbound_receipt", {
    p_receipt_id: receiptId,
    p_discrepancy_note: null,
    p_idempotency_key: randomUUID(),
  });
  await api.rpc("close_outbound_issue", {
    p_issue_id: issueId,
    p_delivered_date: new Date(Date.now() + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10),
    p_delivery_doc_no: null,
    p_idempotency_key: randomUUID(),
  });
  console.log(
    `done: ${changes} changes, channels start=${first} max=${max}, console errors=${errors.length}`,
  );
  if (errors.length > 0) console.log(errors.slice(0, 5).join("\n"));
  if (max > first || errors.length > 0) {
    console.log("LEAK CHECK FAILED");
    process.exit(1);
  }
  console.log("LEAK CHECK PASSED");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
