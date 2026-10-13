import { expect, test, type Page } from "@playwright/test";

import { SCAN_DEDUPE_MS } from "@/lib/scan-dedupe";

import { adminApi } from "./helpers";
import { storageStatePath } from "./auth-state";
import { openReceipt, signInSeed, type Api } from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 3b D: link a real barcode at receiving, scan to look up, and the quick receive. The tests
// share state, so they run in order. Everything is named E2E-... and removed by the teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let tag = "";
let staffApi: Api;
let receiptId = "";
let ean = "";
let caseCode = "";

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staffApi = await signInSeed("STAFF");
  receiptId = await openReceipt(staffApi, fx, `INV-E2E-BC-${tag}`);
  // 13 digits, unique per run
  const unique = String(Date.now()).slice(-9);
  ean = `8850${unique}`;
  caseCode = `1885${unique}`;
});

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

test("receiving: an unknown EAN is linked to an existing product, then remembered; a case barcode preselects CS", async ({
  page,
}) => {
  await page.goto(`/receiving/${receiptId}`);
  await scan(page, ean);
  const panel = page.getByTestId("unknown-barcode");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("unknown-code")).toHaveText(ean);

  // link it to the product, as the barcode of one piece
  await panel.getByLabel("ค้นหาสินค้า (ชื่อหรือรหัส)").fill(fx.p1.sku);
  await panel.getByRole("button", { name: new RegExp(fx.p1.sku) }).click();
  await panel.getByTestId("link-save").click();
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(panel).toHaveCount(0);
  await page.getByLabel("จำนวน", { exact: true }).fill("2");
  await page.getByTestId("receive-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+2");

  // the same EAN on the next scan selects the product directly
  await scan(page, ean);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(page.getByTestId("unknown-barcode")).toHaveCount(0);

  // a case barcode: linked to the CS pack, so scanning it means cases
  await scan(page, caseCode);
  await expect(page.getByTestId("unknown-barcode")).toBeVisible();
  const second = page.getByTestId("unknown-barcode");
  await second.getByLabel("ค้นหาสินค้า (ชื่อหรือรหัส)").fill(fx.p1.sku);
  await second.getByRole("button", { name: new RegExp(fx.p1.sku) }).click();
  await second.getByRole("button", { name: /^CS/ }).click();
  await second.getByTestId("link-save").click();
  await expect(page.getByRole("button", { name: /^CS/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // the next scan of the case barcode preselects CS too. The scan field ignores the same code
  // read twice within SCAN_DEDUPE_MS (on purpose: one label must not count twice), and the steps
  // above can finish faster than that, so wait the window out before scanning the EAN again.
  await page.waitForTimeout(SCAN_DEDUPE_MS + 100);
  await scan(page, ean);
  await expect(page.getByRole("button", { name: /^EA/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The screen moves the focus to the quantity field 50 ms after it selects a product. A scan typed
  // inside that window would have its Enter land in the quantity field, so wait for the move.
  await expect(page.getByLabel("จำนวน", { exact: true })).toBeFocused();
  await scan(page, caseCode);
  await expect(page.getByRole("button", { name: /^CS/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // the barcode is saved on the product and on the pack
  const { data: product } = await adminApi()
    .from("products")
    .select("barcode")
    .eq("id", fx.p1.id)
    .single();
  expect((product as { barcode: string }).barcode).toBe(ean);
});

test("receiving: a new product is created from an unknown barcode", async ({
  page,
}) => {
  const code = `8851${String(Date.now()).slice(-9)}`;
  await page.goto(`/receiving/${receiptId}`);
  await scan(page, code);
  const panel = page.getByTestId("unknown-barcode");
  await panel.getByRole("tab", { name: "สร้างสินค้าใหม่" }).click();
  await panel.getByLabel("รหัสสินค้า (Material Code)").fill(`E2E-NEW-${tag}`);
  await panel.getByLabel("ชื่อสินค้า").fill("สินค้าใหม่จากบาร์โค้ด (E2E)");
  await panel.getByTestId("create-save").click();
  await expect(page.getByTestId("product-sku")).toHaveText(`E2E-NEW-${tag}`);
  const { data } = await adminApi()
    .from("products")
    .select("barcode, customer_id")
    .eq("sku", `E2E-NEW-${tag}`)
    .single();
  expect((data as { barcode: string }).barcode).toBe(code);
  expect((data as { customer_id: string }).customer_id).toBe(fx.customerA.id);
});

test("scan lookup: a product card, the contents of a shelf and the not-found flow", async ({
  page,
}) => {
  // some stock to show
  await page.goto(`/receiving/${receiptId}`);
  await page.goto("/scan");
  await scan(page, fx.p1.qr);
  const card = page.getByTestId("product-card");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("card-sku")).toHaveText(fx.p1.sku);
  await expect(page.getByTestId("card-total")).toContainText("2");
  await expect(card.getByRole("link", { name: "รับเข้า" })).toBeVisible();
  await expect(card.getByRole("link", { name: "เบิกออก" })).toBeVisible();
  await expect(card.getByRole("link", { name: "ย้าย" })).toBeVisible();
  await expect(page.getByTestId("card-movements")).toContainText("รับเข้า");

  // the barcode finds the same card
  await scan(page, ean);
  await expect(page.getByTestId("card-sku")).toHaveText(fx.p1.sku);

  // a shelf
  await scan(page, fx.receiving.qr);
  const location = page.getByTestId("location-card");
  await expect(location).toContainText(fx.receiving.code);
  await expect(location).toContainText(fx.p1.sku);

  // not found, with the link flow
  await scan(page, "9999999999994");
  await expect(page.getByTestId("scan-unknown")).toContainText("ไม่พบ");
  await page.getByRole("button", { name: "ผูกบาร์โค้ดนี้กับสินค้า" }).click();
  await expect(page.getByTestId("unknown-barcode")).toBeVisible();
  // outside a receipt the panel asks for the customer first
  await expect(page.getByLabel("เจ้าของสินค้า")).toBeVisible();
});

test("quick receive: type and scan three items, one daily receipt per customer, undo within 10 minutes", async ({
  page,
}) => {
  await page.goto("/receiving/quick");
  const warehouse = page.getByTestId("quick-warehouse");
  if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);
  // The list shows every quick receipt of the signed-in user today, and the desktop and phone
  // projects run this test at the same time as the same user: count only this test's products.
  const mine = page.getByTestId("quick-entry").filter({
    hasText: new RegExp(`${fx.p1.sku}|${fx.pb.sku}`),
  });

  // 1. typed material code, 2 EA
  await scan(page, fx.p1.sku);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await page.locator("#quick-qty").fill("2");
  await page.locator("#quick-qty").press("Enter");
  await expect(page.getByTestId("result-band")).toContainText("+2");
  await expect(mine).toHaveCount(1);

  // 2. scanned QR of the same customer, 1 case
  await scan(page, fx.p1.qr);
  await page.getByRole("button", { name: /^CS/ }).click();
  await page.locator("#quick-qty").fill("1");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+24");

  // 3. another customer
  await scan(page, fx.pb.qr);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.pb.sku);
  await page.locator("#quick-qty").fill("5");
  await page.locator("#quick-qty").press("Enter");
  await expect(page.getByTestId("result-band")).toContainText("+5");
  await expect(mine).toHaveCount(3);

  const db = adminApi();
  const { data: receipts } = await db
    .from("inbound_receipts")
    .select("customer_id, status")
    .eq("kind", "quick")
    .eq("warehouse_id", fx.warehouse.id);
  const rows = (receipts ?? []) as { customer_id: string; status: string }[];
  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((r) => r.customer_id)).size).toBe(2);
  expect(rows.every((r) => r.status === "open")).toBe(true);

  // undo the 5 EA of customer B within 10 minutes
  const entry = page.getByTestId("quick-entry").filter({ hasText: fx.pb.sku });
  await entry.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(entry).toContainText("ยกเลิกแล้ว");
  const { data: stock } = await db
    .from("stock_levels")
    .select("on_hand")
    .eq("product_id", fx.pb.id);
  expect(
    ((stock ?? []) as { on_hand: number }[]).reduce((n, r) => n + r.on_hand, 0),
  ).toBe(0);
});

test("quick receive: a merchant without lot tracking sees only product, quantity and save", async ({
  page,
}) => {
  await page.goto("/receiving/quick");
  const warehouse = page.getByTestId("quick-warehouse");
  if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);
  await scan(page, fx.p1.sku);
  await expect(page.getByTestId("quick-form")).toBeVisible();
  await expect(page.getByLabel("เลขล็อต")).toHaveCount(0);
  await expect(page.getByLabel("BBD / วันหมดอายุ")).toHaveCount(0);
  // a lot product asks for its lot and BBD
  await scan(page, fx.p2.sku);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p2.sku);
  await expect(page.getByLabel("เลขล็อต")).toBeVisible();
  await expect(page.getByLabel("BBD / วันหมดอายุ")).toBeVisible();
});
