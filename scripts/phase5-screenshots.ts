import "./lib/load-env";

import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { chromium, devices, type Browser, type Page } from "@playwright/test";

import { connectDb } from "./lib/db";
import { assertDevEnvironment } from "./lib/guard";
import { adminClient, call } from "./lib/seed-demo";

// Takes the Phase 5 screenshots (docs/screenshots/phase-5): the blind count screen, the count review
// with a difference, the approval, the variance sheet, the aging / expiring / accuracy reports, the
// rate card, an invoice draft, the invoice print view, the merchant's invoices in the portal and the
// audit viewer, at desktop and Pixel 7 width. It uses the open demo count of `npm run demo:prepare`
// (counts it with one unit short, submits it and APPROVES it: the stock of one demo product goes down
// by 1) and makes, finalizes and then VOIDS the invoice of BRAND-DEMO for last month, so the demo can
// do it again. Run `npm run demo:prepare` afterwards for a fresh count.
// The dev server must be running on http://localhost:3000 with seeded data; sessions come from
// tests/e2e/.auth (created by the E2E global setup).

assertDevEnvironment();

const OUT = path.resolve("docs", "screenshots", "phase-5");
const BASE = "http://localhost:3000";
const state = (name: string) =>
  path.resolve("tests", "e2e", ".auth", `${name}.json`);

type Mode = "desktop" | "mobile";

async function open(
  browser: Browser,
  mode: Mode,
  session: string,
): Promise<Page> {
  const context = await browser.newContext({
    ...(mode === "mobile"
      ? devices["Pixel 7"]
      : { viewport: { width: 1280, height: 900 } }),
    storageState: state(session),
  });
  // the dev server compiles a page the first time it is opened
  context.setDefaultNavigationTimeout(120_000);
  context.setDefaultTimeout(60_000);
  return context.newPage();
}

async function shot(page: Page, name: string, mode: Mode, full = true) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: path.join(
      OUT,
      `${name}-${mode === "mobile" ? "pixel7" : "desktop"}.png`,
    ),
    fullPage: full,
  });
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
  await page.waitForTimeout(1200);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const db = await connectDb();
  const brand = (
    await db.query<{ id: string }>(
      "select id from public.customers where code = 'BRAND-DEMO'",
    )
  ).rows[0];
  const count = (
    await db.query<{ id: string }>(
      "select id from public.stock_counts where status = 'open' and note like 'DEMO%' order by created_at desc limit 1",
    )
  ).rows[0];
  if (!brand || !count) throw new Error("run npm run demo:prepare first");
  const lines = (
    await db.query<{ sku: string; location: string; lot: string | null; system: number }>(
      `select p.sku, loc.code as location, l.lot_no as lot, sl.on_hand as system
         from public.stock_levels sl
         join public.stock_counts c on c.id = $1
         join public.products p on p.id = sl.product_id
         join public.locations loc on loc.id = sl.location_id
         left join public.lots l on l.id = sl.lot_id
        where p.id = any(select jsonb_array_elements_text(c.scope -> 'product_ids')::uuid) and sl.on_hand > 0
        order by p.sku`,
      [count.id],
    )
  ).rows;
  if (lines.length < 2) throw new Error("the demo count needs two lines");

  const browser = await chromium.launch();
  try {
    // ---- the blind count screen (phone) ----------------------------------------------------------
    const phone = await open(browser, "mobile", "staff");
    await phone.goto(`${BASE}/counts/${count.id}/scan`);
    await phone.waitForLoadState("networkidle");
    await shot(phone, "count-scan-start", "mobile", false);
    const first = lines[0];
    const second = lines[1];
    if (!first || !second) throw new Error("two lines expected");
    await scan(phone, first.location);
    await scan(phone, first.sku);
    if (first.lot) {
      await phone.getByTestId(`lot-${first.lot}`).check();
    }
    await phone.getByTestId("count-qty").fill(String(first.system - 1));
    await shot(phone, "count-scan-blind", "mobile", false);
    await phone.getByTestId("count-save").click();
    await phone.waitForTimeout(1500);
    await scan(phone, second.location);
    await scan(phone, second.sku);
    if (second.lot) {
      await phone.getByTestId(`lot-${second.lot}`).check();
    }
    await phone.getByTestId("count-qty").fill(String(second.system));
    await phone.getByTestId("count-save").click();
    await phone.waitForTimeout(1500);
    await shot(phone, "count-scan-lines", "mobile", true);

    // ---- the count page of staff: blind, then submitted ------------------------------------------------
    await phone.goto(`${BASE}/counts/${count.id}`);
    await shot(phone, "count-open-staff", "mobile");
    const staff = await open(browser, "desktop", "staff");
    await staff.goto(`${BASE}/counts/${count.id}`);
    await shot(staff, "count-open-staff", "desktop");
    await staff.getByTestId("count-submit").click();
    await staff.waitForTimeout(2500);
    await shot(staff, "count-submitted-staff", "desktop");

    // ---- the admin: the review with the difference, the approval ----------------------------------------
    const admin = await open(browser, "desktop", "admin");
    await admin.goto(`${BASE}/counts/${count.id}`);
    await shot(admin, "count-review-variance", "desktop");
    await admin.getByTestId("count-approve").click();
    await admin.waitForTimeout(800);
    await admin.screenshot({
      path: path.join(OUT, "count-approve-dialog-desktop.png"),
    });
    await admin.getByTestId("approve-confirm").click();
    await admin.waitForTimeout(3000);
    await shot(admin, "count-approved", "desktop");
    await admin.goto(`${BASE}/counts/${count.id}/print`);
    await shot(admin, "count-variance-sheet", "desktop");

    // ---- reports --------------------------------------------------------------------------------------------------
    await admin.goto(`${BASE}/reports`);
    await shot(admin, "reports-index", "desktop");
    await admin.goto(`${BASE}/reports/count-variance`);
    await shot(admin, "report-count-accuracy", "desktop");
    await admin.goto(`${BASE}/reports/aging`);
    await shot(admin, "report-aging", "desktop");
    await admin.goto(`${BASE}/reports/expiring?days=120`);
    await shot(admin, "report-expiring", "desktop");
    const phoneAdmin = await open(browser, "mobile", "admin");
    await phoneAdmin.goto(`${BASE}/reports/aging`);
    await shot(phoneAdmin, "report-aging", "mobile", false);

    // ---- billing ----------------------------------------------------------------------------------------------------
    await admin.goto(`${BASE}/admin/billing/rates?customer=${brand.id}`);
    await shot(admin, "rate-card", "desktop");
    await admin.goto(`${BASE}/admin/settings`);
    await shot(admin, "settings-billing", "desktop");

    // last month's draft, made by the admin
    const adminApi = await adminClient();
    const lastMonth = await db.query<{ month: string }>(
      "select to_char(date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month', 'YYYY-MM-DD') as month",
    );
    const month = lastMonth.rows[0]?.month ?? "";
    // an earlier run may have left a draft or a finalized invoice: void a finalized one first
    const live = (
      await db.query<{ id: string; status: string }>(
        "select id, status from public.invoices where customer_id = $1 and period_month = $2 and status <> 'void'",
        [brand.id, month],
      )
    ).rows[0];
    if (live?.status === "finalized") {
      await call(adminApi, "void_invoice", {
        p_invoice_id: live.id,
        p_reason: "ล้างข้อมูลก่อนถ่ายภาพหน้าจอ",
        p_idempotency_key: randomUUID(),
      });
    }
    const draft = await call<{ id: string }>(adminApi, "generate_invoice_draft", {
      p_customer_id: brand.id,
      p_month: month,
      p_idempotency_key: randomUUID(),
    });
    await admin.goto(`${BASE}/dashboard`);
    await shot(admin, "dashboard-todo", "desktop", false);
    await admin.goto(`${BASE}/admin/billing`);
    await shot(admin, "billing-month", "desktop");
    await admin.goto(`${BASE}/admin/billing/invoices/${draft.id}`);
    await shot(admin, "invoice-draft", "desktop");
    // open the first drill-down for the picture
    await admin.locator("details > summary").first().click();
    await admin.waitForTimeout(500);
    await admin.screenshot({
      path: path.join(OUT, "invoice-draft-drilldown-desktop.png"),
      fullPage: true,
    });
    const phoneBilling = await open(browser, "mobile", "admin");
    await phoneBilling.goto(`${BASE}/admin/billing/invoices/${draft.id}`);
    await shot(phoneBilling, "invoice-draft", "mobile");

    await admin.goto(`${BASE}/admin/billing/invoices/${draft.id}`);
    await admin.getByTestId("invoice-finalize").click();
    await admin.getByTestId("finalize-confirm").click();
    await admin.waitForTimeout(3000);
    await shot(admin, "invoice-finalized", "desktop");
    await admin.goto(`${BASE}/admin/billing/invoices/${draft.id}/print`);
    await shot(admin, "invoice-print", "desktop");

    // ---- the merchant's portal ---------------------------------------------------------------------------------
    const portal = await open(browser, "desktop", "customer_brand");
    await portal.goto(`${BASE}/portal/invoices`);
    await shot(portal, "portal-invoices", "desktop");
    await portal.goto(`${BASE}/portal/invoices/${draft.id}`);
    await portal.locator("details > summary").first().click();
    await shot(portal, "portal-invoice", "desktop");
    const portalPhone = await open(browser, "mobile", "customer_brand");
    await portalPhone.goto(`${BASE}/portal/invoices`);
    await shot(portalPhone, "portal-invoices", "mobile");
    await portalPhone.goto(`${BASE}/portal/invoices/${draft.id}`);
    await shot(portalPhone, "portal-invoice", "mobile");

    // ---- the audit viewer --------------------------------------------------------------------------------------
    await admin.goto(`${BASE}/admin/audit?table=stock_counts&record=${count.id}`);
    await admin.locator("details > summary").first().click();
    await admin.waitForTimeout(500);
    await shot(admin, "audit-viewer", "desktop");
    await admin.goto(`${BASE}/admin/audit?table=invoices`);
    await shot(admin, "audit-invoices", "desktop", false);

    // ---- put the demo back: void the invoice so the demo can make it again -----------------------------------
    await call(adminApi, "void_invoice", {
      p_invoice_id: draft.id,
      p_reason: "ล้างข้อมูลหลังถ่ายภาพหน้าจอ",
      p_idempotency_key: randomUUID(),
    });
  } finally {
    await browser.close();
    await db.end();
  }
  console.log("Screenshots saved in docs/screenshots/phase-5");
}

main().catch((error: unknown) => {
  console.error(
    `phase5-screenshots failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
