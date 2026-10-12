import { expect, test, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { adminApi } from "./helpers";
import {
  adjustEa,
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 5 stock counts: a blind count by typed scans, a recount, a movement between the count and
// the approval, the second-step approval by an admin, the uncounted-lines flow and the role
// boundaries. Everything is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let staff: Api;

async function onHandAt(
  productId: string,
  locationId: string,
): Promise<number> {
  const { data } = await adminApi()
    .from("stock_levels")
    .select("on_hand")
    .eq("product_id", productId)
    .eq("location_id", locationId);
  return (data ?? []).reduce((sum, row) => sum + row.on_hand, 0);
}

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

async function createCount(
  page: Page,
  scope: "all" | "locations",
  locations?: string,
): Promise<string> {
  await page.goto("/counts/new");
  await page.locator("#warehouseId").selectOption(fx.warehouse.id);
  await page.getByTestId(`scope-${scope}`).check();
  if (locations) {
    await page.locator("#locationCodes").fill(locations);
  }
  await page.getByTestId("count-create").click();
  await expect(page).toHaveURL(/\/counts\/[0-9a-f-]{36}$/, {
    timeout: 30_000,
  });
  return page.url().split("/").pop() as string;
}

test.beforeAll(async ({}, testInfo) => {
  const tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `INV-E2E-CNT-${tag}`);
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 20);
  await receiveEa(staff, receipt, fx.p1.id, fx.s2.id, 5);
});

test("1. a blind count with a recount, a movement before the approval and the admin approval", async ({
  page,
  browser,
}) => {
  const countId = await createCount(page, "locations", "S1, S2");
  await expect(page.getByTestId("count-actions")).toBeVisible();

  await page.getByTestId("count-go-scan").click();
  await expect(page).toHaveURL(/\/scan$/);
  await scan(page, fx.s1.qr);
  await expect(page.getByTestId("result-band")).toContainText(
    `ตำแหน่ง ${fx.s1.code}`,
  );
  await scan(page, fx.p1.sku);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  // blind: nothing on the screen says what the system holds, and the field starts empty
  await expect(page.getByTestId("count-qty")).toHaveValue("");
  await expect(page.getByTestId("count-entry")).not.toContainText("ในระบบ");
  await page.getByTestId("count-qty").fill("18");
  await page.getByTestId("count-save").click();
  await expect(page.getByTestId("result-band")).toContainText("บันทึก");
  await expect(page.getByTestId("counted-line")).toHaveCount(1);
  await expect(page.getByTestId("counted-qty")).toHaveText("18");
  await expect(page.getByTestId("counted-lines")).not.toContainText("ในระบบ");
  // the result band fades after a few seconds, so the whole screen is checked instead of the band
  await expect(page.getByRole("main")).not.toContainText("ในระบบ");

  // a recount of the same line replaces the figure and keeps the history
  await page.getByTestId("recount").click();
  await page.getByTestId("count-qty").fill("19");
  await page.getByTestId("count-save").click();
  await expect(page.getByTestId("result-band")).toContainText("นับใหม่");
  await expect(page.getByTestId("counted-qty")).toHaveText("19");
  await expect(page.getByTestId("counted-line")).toHaveCount(1);

  // the second location
  await scan(page, fx.s2.qr);
  await scan(page, fx.p1.sku);
  await page.getByTestId("count-qty").fill("5");
  await page.getByTestId("count-save").click();
  await expect(page.getByTestId("result-band")).toContainText("บันทึก");

  // staff cannot see the system figure while the count is open
  await page.goto(`/counts/${countId}`);
  await expect(page.getByTestId("blind-note")).toBeVisible();
  await expect(page.getByTestId(`counted-${fx.p1.sku}`).first()).toBeVisible();
  await expect(page.getByTestId(`system-${fx.p1.sku}`)).toHaveCount(0);

  // while the count waits, 3 units leave S1 (a real movement): 20 -> 17
  await adjustEa(staff, fx.p1.id, fx.s1.id, -3);

  await page.getByTestId("count-submit").click();
  await expect(page.getByTestId("count-actions")).toContainText(
    "รอผู้ดูแลระบบอนุมัติ",
  );
  // after the submit staff see the figures: system 20, counted 19
  await expect(page.getByTestId(`system-${fx.p1.sku}`).first()).toBeVisible();
  await expect(page.getByTestId(`delta-${fx.p1.sku}`).first()).toContainText(
    "ขาด",
  );
  expect(await onHandAt(fx.p1.id, fx.s1.id)).toBe(17);

  // the admin approves; the stock is 20 - 3 (moved) - 1 (counted short) = 16
  const adminContext = await browser.newContext({
    storageState: storageStatePath("ADMIN"),
  });
  const admin = await adminContext.newPage();
  await admin.goto(`/counts/${countId}`);
  await expect(admin.getByTestId("variance-accuracy")).toHaveText("50%");
  await expect(admin.getByTestId("count-approve")).toBeVisible();
  await admin.getByTestId("count-approve").click();
  await expect(admin.getByTestId("approve-summary")).toContainText("50%");
  await admin.getByTestId("approve-confirm").click();
  await expect(admin.getByText("อนุมัติแล้ว").first()).toBeVisible({
    timeout: 30_000,
  });
  expect(await onHandAt(fx.p1.id, fx.s1.id)).toBe(16);
  expect(await onHandAt(fx.p1.id, fx.s2.id)).toBe(5);

  // the variance sheet prints
  await admin.goto(`/counts/${countId}/print`);
  await expect(admin.getByTestId("print-lines")).toContainText(fx.p1.sku);
  await expect(admin.getByTestId("print-summary")).toContainText("2 รายการ");
  await adminContext.close();

  // a finished count takes no more lines
  await page.goto(`/counts/${countId}/scan`);
  await expect(page.locator("body")).toContainText("ปิดการนับแล้ว");
});

test("2. stock that was not counted must be confirmed as zero, and an admin can cancel a count", async ({
  page,
  browser,
}) => {
  const countId = await createCount(page, "all");
  await page.goto(`/counts/${countId}/scan`);
  await scan(page, fx.s1.qr);
  await expect(page.getByTestId("result-band")).toContainText(
    `ตำแหน่ง ${fx.s1.code}`,
  );
  await scan(page, fx.p1.sku);
  await page.getByTestId("count-qty").fill("16");
  await page.getByTestId("count-save").click();
  await expect(page.getByTestId("result-band")).toContainText("บันทึก");

  await page.goto(`/counts/${countId}`);
  // S2 holds 5 of the product and was never counted
  await expect(page.getByTestId("progress-uncounted")).toHaveText("1");
  await page.getByTestId("count-submit").click();
  await expect(page.getByTestId("uncounted-panel")).toBeVisible();
  await expect(page.getByTestId("uncounted-list")).toContainText(fx.p1.sku);
  await expect(page.getByTestId("uncounted-list")).toContainText(fx.s2.code);
  await page.getByTestId("confirm-uncounted-zero").click();
  await expect(page.getByTestId("count-actions")).toContainText(
    "รอผู้ดูแลระบบอนุมัติ",
  );

  // staff have no approve or cancel button
  await expect(page.getByTestId("count-approve")).toHaveCount(0);
  await expect(page.getByTestId("count-cancel")).toHaveCount(0);

  const adminContext = await browser.newContext({
    storageState: storageStatePath("ADMIN"),
  });
  const admin = await adminContext.newPage();
  await admin.goto(`/counts/${countId}`);
  await admin.getByTestId("count-cancel").click();
  await admin
    .getByTestId("count-cancel-reason")
    .fill("นับผิดตำแหน่ง ต้องนับใหม่");
  await admin.getByTestId("count-cancel-confirm").click();
  await expect(admin.getByText("ยกเลิก").first()).toBeVisible({
    timeout: 30_000,
  });
  await adminContext.close();
  // nothing was applied
  expect(await onHandAt(fx.p1.id, fx.s2.id)).toBe(5);
});

test("3. counts are for staff and admins only", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_A"),
  });
  const page = await context.newPage();
  await page.goto("/counts");
  await expect(page).toHaveURL(/\/portal/);
  await context.close();
});
