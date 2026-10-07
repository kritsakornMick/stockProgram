import "./lib/load-env";

import { mkdirSync } from "node:fs";
import path from "node:path";

import { chromium, devices } from "@playwright/test";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";

// Takes the Phase 2 screenshots (docs/screenshots/phase-2) at desktop and phone width, signed in
// as the seed staff user. The dev server must already be running on http://localhost:3000 and
// `npm run seed:dev` must have been run. Usage: npx tsx scripts/phase2-screenshots.ts

assertDevEnvironment();

const OUT = path.resolve("docs", "screenshots", "phase-2");
const BASE = "http://localhost:3000";
const STAFF_STATE = path.resolve("tests", "e2e", ".auth", "staff.json");

function bangkokDate(offsetDays: number): string {
  const date = new Date(Date.now() + 7 * 3_600_000 + offsetDays * 86_400_000);
  return date.toISOString().slice(0, 10);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const db = await connectDb();
  const scalar = async (text: string, values: unknown[] = []) =>
    (await db.query<{ id: string }>(text, values)).rows[0]?.id ?? "";

  const customer = await scalar(
    "select id from public.customers where code = 'BRAND-DEMO'",
  );
  const receiptOpen = await scalar(
    "select id from public.inbound_receipts where supplier_invoice_no = 'INV-DEMO-0004'",
  );
  const receiptClosed = await scalar(
    "select id from public.inbound_receipts where supplier_invoice_no = 'INV-DEMO-0002'",
  );
  const issueOpen = await scalar(
    "select id from public.outbound_issues where customer_id = $1 and status = 'open' order by created_at desc limit 1",
    [customer],
  );
  const issueClosed = await scalar(
    "select id from public.outbound_issues where delivery_doc_no = 'DO-DEMO-0001'",
  );
  const product = await scalar(
    "select id from public.products where customer_id = $1 and sku = '90010001'",
    [customer],
  );
  await db.end();

  const from = bangkokDate(-30);
  const to = bangkokDate(0);
  const pages: [string, string][] = [
    ["receiving-list", "/receiving"],
    ["receiving-new", "/receiving/new"],
    ["receiving-open", `/receiving/${receiptOpen}`],
    ["receiving-closed", `/receiving/${receiptClosed}`],
    ["receiving-print", `/receiving/${receiptClosed}/print`],
    ["issues-list", "/issues"],
    ["issue-open", `/issues/${issueOpen}`],
    ["issue-closed", `/issues/${issueClosed}`],
    ["issue-print", `/issues/${issueClosed}/print`],
    ["stock-list", "/stock"],
    ["stock-adjust", "/stock/adjust"],
    ["stock-import", "/stock/import"],
    ["scan-move", "/scan/move"],
    ["product-stock", `/products/${product}?tab=stock`],
    ["product-card", `/products/${product}?tab=card&from=${from}&to=${to}`],
    [
      "reports-client-movement",
      `/reports/client?customer=${customer}&from=${from}&to=${to}`,
    ],
    [
      "reports-client-stock",
      `/reports/client?tab=stock&customer=${customer}&asOf=${to}`,
    ],
    ["reports-movements", `/reports/movements?from=${from}&to=${to}`],
  ];

  const browser = await chromium.launch();
  try {
    for (const [label, context] of [
      ["desktop", { viewport: { width: 1280, height: 900 } }],
      ["mobile", devices["Pixel 7"]],
    ] as const) {
      const ctx = await browser.newContext({
        ...context,
        storageState: STAFF_STATE,
        baseURL: BASE,
      });
      const page = await ctx.newPage();
      for (const [name, url] of pages) {
        await page.goto(url, { waitUntil: "networkidle" });
        await page.waitForTimeout(400);
        await page.screenshot({
          path: path.join(OUT, `${name}-${label}.png`),
          fullPage: true,
        });
        console.log(`${name}-${label}.png`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
