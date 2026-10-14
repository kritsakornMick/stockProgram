import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { rpc } from "../../src/lib/supabase/rpc";
import { storageStatePath } from "./auth-state";
import { fillLogin } from "./helpers";
import {
  createPortalUser,
  openReceipt,
  signInSeed,
  type Api,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 3b E: issue with a price, then the sales report, the dashboard and the brand owner's
// sales tab. The tests share state, so they run in order.

test.describe.configure({ mode: "serial" });

let fx: StockFixture;
let tag = "";
let staffApi: Api;
let issueId = "";
let portalUser: PortalUser;
const activity = () => `E2E-SALE-${tag}`;

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staffApi = await signInSeed("STAFF");
  const receipt = await openReceipt(staffApi, fx, `INV-E2E-SALE-${tag}`);
  // 100 EA of P1 at a cost of 20.00
  await rpc(staffApi, "receive_stock", {
    p_receipt_id: receipt,
    p_product_id: fx.p1.id,
    p_location_id: fx.receiving.id,
    p_qty: 100,
    p_uom: null,
    p_lot_no: null,
    p_expiry_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
    p_unit_cost: 20,
  });
  const issue = await rpc(staffApi, "create_outbound_issue", {
    p_customer_id: fx.customerA.id,
    p_warehouse_id: fx.warehouse.id,
    p_delivery_doc_no: null,
    p_activity_ref: activity(),
    p_ship_to: null,
    p_delivered_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  issueId = (issue.data as { id: string }).id;
  portalUser = await createPortalUser(fx, `s${tag}`);
});

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

test("issue with a price shows the revenue; a price of 0 shows the free-goods badge", async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await context.newPage();
  try {
    await page.goto(`/issues/${issueId}`);
    await scan(page, fx.p1.qr);
    await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
    await page.getByLabel("จำนวนที่เบิก").fill("10");
    await page.getByLabel("ราคาขาย/หน่วย (บาท)").fill("30");
    await expect(page.getByTestId("free-price-badge")).toHaveCount(0);
    await page.getByTestId("issue-confirm-fefo").click();
    // 10 EA x 30.00 = 300.00
    await expect(page.getByTestId("result-band")).toContainText("300.00 บาท");

    // a price per CS: 480 for 24 EA = 20.00 per EA
    await scan(page, fx.p1.qr);
    await page.getByRole("button", { name: /^CS/ }).first().click();
    await page.getByLabel("จำนวนที่เบิก").fill("1");
    await page.getByLabel("ราคาขาย/หน่วย (บาท)").fill("480");
    await page.getByRole("button", { name: "ต่อ CS" }).click();
    await expect(page.getByTestId("price-per-base")).toHaveText(
      "= 20.00 บาท/EA",
    );
    await page.getByTestId("issue-confirm-fefo").click();
    await expect(page.getByTestId("result-band")).toContainText("480.00 บาท");

    // a price of 0: samples and promotion goods
    await scan(page, fx.p1.qr);
    await page.getByLabel("จำนวนที่เบิก").fill("5");
    await page.getByLabel("ราคาขาย/หน่วย (บาท)").fill("0");
    await expect(page.getByTestId("free-price-badge")).toBeVisible();
    await page.getByTestId("issue-confirm-fefo").click();
    await expect(page.getByTestId("result-band")).toContainText("ไม่คิดราคา");
  } finally {
    await context.close();
  }
});

test("the sales report, the dashboard KPI and the product price", async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await context.newPage();
  try {
    // 300.00 + 480.00 + 0.00 = 780.00 revenue; cost 39 EA x 20.00 = 780.00; profit 0.00
    await page.goto(
      `/reports/sales?customer=${fx.customerA.id}&activity=${encodeURIComponent(activity())}`,
    );
    await expect(page.getByTestId("sales-revenue")).toHaveText("780.00");
    await expect(page.getByTestId("sales-cost")).toHaveText("780.00");
    await expect(page.getByTestId("sales-profit")).toHaveText("0.00");
    await expect(
      page.getByTestId("sales-table").locator("tr", { hasText: fx.p1.sku }),
    ).toContainText("39");
    await expect(page.getByTestId("sales-chart")).toBeVisible();

    await page.goto("/dashboard");
    await expect(page.getByTestId("kpi-sales-month")).toContainText("฿");
    await expect(page.getByTestId("kpi-sales-month")).toContainText(
      "กำไรขั้นต้น",
    );

    // the price is on the product form
    await page.goto(`/products/${fx.p1.id}/edit`);
    await page.getByLabel("ราคาขาย (บาท/EA)").fill("45.5");
    await page.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(page.getByText("บันทึกเรียบร้อย")).toBeVisible();
    await page.goto(`/products/${fx.p1.id}`);
    await expect(page.getByText("45.50 บาท/EA")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("the brand owner sees no sales", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  try {
    await fillLogin(page, portalUser.email, portalUser.password);
    await expect(page).toHaveURL(/\/portal$/, { timeout: 60_000 });
    // Owner decision 2026-10-14: customers never see money. No sales card, no sales tab.
    await expect(page.getByTestId("portal-kpi-sales")).toHaveCount(0);
    await expect(page.getByTestId("portal-tab-sales")).toHaveCount(0);
    await expect(page.getByText("ยอดขาย")).toHaveCount(0);
    expect(await page.content()).not.toContain("฿");
    // the old address shows the stock view, with no sales table
    await page.goto("/portal?tab=sales");
    await expect(page.getByTestId("portal-sales")).toHaveCount(0);
    await expect(page.getByTestId("portal-sales-revenue")).toHaveCount(0);
    await expect(page.getByTestId("portal-stock")).toBeVisible();
    expect(await page.content()).not.toContain("฿");
  } finally {
    await context.close();
  }
});
