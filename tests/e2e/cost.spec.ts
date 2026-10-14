import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { rpc } from "../../src/lib/supabase/rpc";
import { storageStatePath } from "./auth-state";
import { fillLogin } from "./helpers";
import {
  createPlainProduct,
  createPortalUser,
  openReceipt,
  signInSeed,
  type Api,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 3b A-C: cost at receiving, stock value, value by activity, revaluation by an admin, and
// what a brand owner sees. The tests share state, so they run in order. Everything is named
// E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });

let fx: StockFixture;
let tag = "";
let staffApi: Api;
let receiptId = "";
let portalUser: PortalUser;

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staffApi = await signInSeed("STAFF");
  receiptId = await openReceipt(staffApi, fx, `INV-E2E-COST-${tag}`);
  portalUser = await createPortalUser(fx, `c${tag}`);
});

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

test("receiving with a cost per CS shows the value, and the stock list adds up", async ({
  browser,
}) => {
  const context = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await context.newPage();
  try {
    await page.goto(`/receiving/${receiptId}`);
    await scan(page, fx.p1.qr);
    await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
    await page.getByRole("button", { name: /^CS/ }).click();
    await page.getByLabel("จำนวน", { exact: true }).fill("3");

    // The cost is typed per CS (480 for 24 EA) and shown per EA.
    await page.getByLabel("ต้นทุนต่อหน่วย (บาท)").fill("480");
    await page.getByRole("button", { name: "ต่อ CS" }).click();
    await expect(page.getByTestId("cost-per-base")).toHaveText(
      "= 20.00 บาท/EA",
    );
    await page.getByTestId("receive-save").click();
    // 72 EA at 20.00 = 1,440.00
    await expect(page.getByTestId("result-band")).toContainText("+72");
    await expect(page.getByTestId("result-band")).toContainText("1,440.00 บาท");

    // A second receipt without any cost: receiving is not blocked, the pool becomes unknown.
    await scan(page, fx.p1.qr);
    await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
    await page.getByLabel("จำนวน", { exact: true }).fill("2");
    await page.getByTestId("receive-save").click();
    await expect(page.getByTestId("result-band")).toContainText("+2");
    await expect(page.getByTestId("result-band")).toContainText("ไม่มีต้นทุน");

    await page.goto(
      `/stock?customer=${fx.customerA.id}&q=${encodeURIComponent(fx.p1.sku)}`,
    );
    await expect(
      page.locator('[data-testid="no-cost"]:visible').first(),
    ).toBeVisible();
    // Only rows without a cost
    await page.goto(
      `/stock?customer=${fx.customerA.id}&q=${encodeURIComponent(fx.p1.sku)}&nocost=1`,
    );
    await expect(
      page.locator('[data-testid="no-cost"]:visible').first(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test("a pool with a known average: stock value, value by activity and the cost tab", async ({
  browser,
}) => {
  const sku = `E2E-C2-${tag}`;
  const productId = await createPlainProduct(fx, sku);
  const api = staffApi;
  const receipt = await openReceipt(api, fx, `INV-E2E-COST2-${tag}`);
  await rpc(api, "receive_stock", {
    p_receipt_id: receipt,
    p_product_id: productId,
    p_location_id: fx.receiving.id,
    p_qty: 10,
    p_uom: null,
    p_lot_no: null,
    p_expiry_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
    p_unit_cost: 20,
  });
  await rpc(api, "receive_stock", {
    p_receipt_id: receipt,
    p_product_id: productId,
    p_location_id: fx.receiving.id,
    p_qty: 30,
    p_uom: null,
    p_lot_no: null,
    p_expiry_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
    p_unit_cost: 24,
  });
  const issue = await rpc(api, "create_outbound_issue", {
    p_customer_id: fx.customerA.id,
    p_warehouse_id: fx.warehouse.id,
    p_delivery_doc_no: null,
    p_activity_ref: `E2E-ACT-${tag}`,
    p_ship_to: null,
    p_delivered_date: null,
    p_note: null,
    p_idempotency_key: randomUUID(),
  });
  const issueId = (issue.data as { id: string }).id;
  await rpc(api, "issue_stock", {
    p_issue_id: issueId,
    p_product_id: productId,
    p_qty: 15,
    p_uom: null,
    p_allocations: null,
    p_override_reason: null,
    p_idempotency_key: randomUUID(),
  });

  const context = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await context.newPage();
  try {
    // 25 EA at the average 23.00 = 575.00
    await page.goto(
      `/stock?customer=${fx.customerA.id}&q=${encodeURIComponent(sku)}`,
    );
    await expect(
      page.locator('[data-testid="row-value"]:visible').first(),
    ).toHaveText("575.00");

    // The issue is worth 15 x 23.00 = 345.00
    await page.goto(`/reports/value-by-activity?customer=${fx.customerA.id}`);
    const row = page
      .getByTestId("activity-table")
      .locator("tr", { hasText: `E2E-ACT-${tag}` });
    await expect(row).toContainText("345.00");
    await row.getByRole("link", { name: "ดูเอกสาร" }).click();
    await expect(page.getByTestId("activity-documents")).toContainText("GI-");

    await page.goto(`/products/${productId}?tab=cost`);
    await expect(page.getByTestId("pool-avg")).toHaveText("23.00");
    await expect(page.getByTestId("pool-value")).toHaveText("575.00");
    // Staff cannot correct a cost
    await expect(page.getByRole("button", { name: "ปรับต้นทุน" })).toHaveCount(
      0,
    );

    // The valuation report
    await page.goto(`/reports/valuation?customer=${fx.customerA.id}`);
    await expect(page.getByTestId("valuation-total")).toBeVisible();
  } finally {
    await context.close();
  }

  // An admin revalues the pool with a reason: the value changes.
  const adminContext = await browser.newContext({
    storageState: storageStatePath("ADMIN"),
  });
  const admin = await adminContext.newPage();
  try {
    await admin.goto(`/products/${productId}?tab=cost`);
    await admin.getByRole("button", { name: "ปรับต้นทุน" }).click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByLabel("ต้นทุนใหม่ (บาท/EA)").fill("25");
    await dialog.getByLabel("เหตุผล").fill("abc");
    await dialog.getByRole("button", { name: "บันทึกการปรับต้นทุน" }).click();
    await expect(
      dialog.getByText("กรุณาใส่เหตุผลอย่างน้อย 5 ตัวอักษร"),
    ).toBeVisible();
    await dialog.getByLabel("เหตุผล").fill("แก้ตามใบกำกับภาษีจริง");
    await dialog.getByRole("button", { name: "บันทึกการปรับต้นทุน" }).click();
    await expect(dialog).toHaveCount(0);
    // 25 EA x 25.00 = 625.00
    await expect(admin.getByTestId("pool-value")).toHaveText("625.00");
    await expect(admin.getByTestId("revaluations")).toContainText(
      "แก้ตามใบกำกับภาษีจริง",
    );
    await admin.goto(
      `/stock?customer=${fx.customerA.id}&q=${encodeURIComponent(sku)}`,
    );
    await expect(
      admin.locator('[data-testid="row-value"]:visible').first(),
    ).toHaveText("625.00");
  } finally {
    await adminContext.close();
  }
});

test("a brand owner sees no value of its own stock, in the page or in the data", async ({
  browser,
}) => {
  const contexts = await Promise.all([
    browser.newContext({ storageState: { cookies: [], origins: [] } }),
    browser.newContext({ storageState: storageStatePath("CUSTOMER_B") }),
  ]);
  const owner = await contexts[0].newPage();
  const other = await contexts[1].newPage();
  try {
    await fillLogin(owner, portalUser.email, portalUser.password);
    await expect(owner).toHaveURL(/\/portal$/, { timeout: 60_000 });
    // Owner decision 2026-10-14: no stock value card and no value tab, not even for its own stock.
    await expect(owner.getByTestId("portal-kpi-value")).toHaveCount(0);
    await expect(owner.getByTestId("portal-tab-value")).toHaveCount(0);
    expect(await owner.content()).not.toContain("฿");
    expect(await (await owner.request.get("/portal")).text()).not.toContain(
      "฿",
    );

    // the old tab address shows the stock view, never the activity values
    for (const page of [owner, other]) {
      await page.goto("/portal?tab=value");
      await expect(page.getByTestId("portal-value")).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(`E2E-ACT-${tag}`);
      expect(await page.content()).not.toContain("฿");
    }
  } finally {
    await contexts[0].close();
    await contexts[1].close();
  }
});
