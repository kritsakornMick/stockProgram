import { expect, test, type Page } from "@playwright/test";

import { adminApi } from "./helpers";
import { storageStatePath } from "./auth-state";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Quick receive without a scanner: suggestions while typing (a keyboard-driven combobox) and the
// "เลือกจากรายการ" picker with a customer filter. Everything is named E2E-... and removed by the
// global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let tag = "";
let barcode = "";
// A part of the product name that only this run's product contains (the name has the tag).
let nameBit = "";

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  barcode = `8860${String(Date.now()).slice(-9)}`;
  nameBit = `กรอบ ${tag}`;
  const db = adminApi();
  const renamed = await db
    .from("products")
    .update({ name: `ขนมปังกรอบ ${tag} (E2E)`, barcode })
    .eq("id", fx.p1.id);
  expect(renamed.error).toBeNull();
});

async function openQuick(page: Page) {
  await page.goto("/receiving/quick");
  const warehouse = page.getByTestId("quick-warehouse");
  if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);
  await expect(page.getByTestId("scan-input")).toBeVisible();
}

// The list of today's quick receipts shows every receipt of the signed-in user: look only at the
// rows of this run's products.
function myEntries(page: Page, sku: string) {
  return page.getByTestId("quick-entry").filter({ hasText: sku });
}

test("typing part of a name suggests the product; arrow keys + Enter pick it, the quantity has the focus", async ({
  page,
}) => {
  await openQuick(page);
  const input = page.getByRole("combobox", { name: /สแกนบาร์โค้ด/ });
  await input.fill(nameBit);

  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const options = list.getByRole("option");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText(fx.p1.sku);
  await expect(options.first()).toContainText(fx.customerA.code);
  await expect(options.first()).toContainText("คงเหลือ 0 ชิ้น");
  await expect(input).toHaveAttribute("aria-expanded", "true");
  // a thumbnail: the photo, or the box icon when the product has none
  await expect(options.first().getByTestId("product-thumb")).toBeVisible();

  // nothing is chosen until the arrow key moves onto it
  await expect(options.first()).toHaveAttribute("aria-selected", "false");
  await input.press("ArrowDown");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  const optionId = await options.first().getAttribute("id");
  await expect(input).toHaveAttribute("aria-activedescendant", optionId ?? "");
  await input.press("Enter");

  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(list).toHaveCount(0);
  const qty = page.locator("#quick-qty");
  await expect(qty).toBeFocused();
  // big +/- buttons
  await expect(page.getByRole("button", { name: "เพิ่มจำนวน" })).toBeVisible();
  await expect(page.getByRole("button", { name: "ลดจำนวน" })).toBeVisible();
  // the keyboard types straight into the quantity, Enter receives
  await page.keyboard.type("3");
  await expect(qty).toHaveValue("3");
  await qty.press("Enter");

  await expect(page.getByTestId("result-band")).toContainText("+3");
  await expect(page.getByText(`รับเข้า ${fx.p1.sku} +3`)).toBeVisible();
  await expect(myEntries(page, fx.p1.sku)).toHaveCount(1);
  // the picker is cleared and the search field has the focus again
  await expect(page.getByTestId("quick-form")).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");

  // the stock shown in the suggestions is the server's number
  await input.fill(nameBit);
  await expect(
    page.getByTestId("product-suggestion").first().getByText("คงเหลือ"),
  ).toContainText("คงเหลือ 3 ชิ้น");
});

test("Escape closes the list; a click or tap on a row picks the product; the list matches SKU, too", async ({
  page,
}) => {
  await openQuick(page);
  const input = page.getByTestId("scan-input");
  await input.fill(`p1-${tag.toLowerCase()}`);
  const options = page.getByTestId("product-suggestion");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText(fx.p1.sku);

  await input.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(input).toHaveValue(`p1-${tag.toLowerCase()}`);

  // typing again opens it, and a click picks the row
  await input.press("Backspace");
  await input.pressSequentially(tag.slice(-1).toLowerCase());
  await expect(options).toHaveCount(1);
  await options.first().click();
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(page.locator("#quick-qty")).toBeFocused();
  // the plus button changes the quantity
  await page.getByRole("button", { name: "เพิ่มจำนวน" }).click();
  await page.getByRole("button", { name: "เพิ่มจำนวน" }).click();
  await expect(page.locator("#quick-qty")).toHaveValue("2");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+2");
});

test("a product with lots asks for lot and BBD after it is picked from the list", async ({
  page,
}) => {
  await openQuick(page);
  const input = page.getByTestId("scan-input");
  await input.fill(fx.p2.sku);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p2.sku);
  await expect(page.getByLabel("เลขล็อต")).toBeVisible();
  await expect(page.getByLabel("BBD / วันหมดอายุ")).toBeVisible();
  const save = page.getByTestId("quick-save");
  await expect(save).toHaveText("รับเข้า");
  await page.keyboard.type("5");
  await expect(save).toBeDisabled();
  await page.getByLabel("เลขล็อต").fill(`LOT-${tag}`);
  await page.getByLabel("BBD / วันหมดอายุ").fill("2030-01-31");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId("result-band")).toContainText("+5");
  await expect(myEntries(page, fx.p2.sku)).toHaveCount(1);
});

test("เลือกจากรายการ: filter by customer, search, tap a product, then receive", async ({
  page,
}) => {
  await openQuick(page);
  await page.getByRole("button", { name: "เลือกจากรายการ" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  // customer B only has its own product
  await dialog.getByLabel("เจ้าของสินค้า").selectOption(fx.customerB.id);
  const items = dialog.getByTestId("picker-item");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(fx.pb.sku);
  await expect(items.first()).toContainText(fx.customerB.code);
  await expect(dialog.getByText(fx.p1.sku)).toHaveCount(0);

  // customer A has the others; the search box narrows them
  await dialog.getByLabel("เจ้าของสินค้า").selectOption(fx.customerA.id);
  await expect(dialog.getByText(fx.p2.sku)).toBeVisible();
  await expect(dialog.getByText(fx.pb.sku)).toHaveCount(0);
  await dialog.getByLabel("ค้นหา").fill(nameBit);
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(fx.p1.sku);

  await items.first().click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(page.locator("#quick-qty")).toBeFocused();
  await page.keyboard.type("4");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+4");
  await expect(page.getByTestId("scan-input")).toBeFocused();
  await expect(
    myEntries(page, fx.p1.sku).filter({ hasText: "+4 " }),
  ).toHaveCount(1);
});

test("a scanner still works: an exact barcode or SKU plus Enter goes straight in, with or without a list", async ({
  page,
}) => {
  await openQuick(page);
  const input = page.getByTestId("scan-input");

  // typed like a scanner: fast, then Enter at once
  await input.pressSequentially(barcode, { delay: 3 });
  await input.press("Enter");
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(input).toHaveValue("");
  await page.locator("#quick-qty").fill("1");
  await page.locator("#quick-qty").press("Enter");
  await expect(page.getByTestId("result-band")).toContainText("+1");

  // Enter on a typed SKU while the list is open (no arrow key used) scans the text as before
  await input.fill(fx.p2.sku);
  await expect(page.getByTestId("product-suggestion")).toHaveCount(1);
  await input.press("Enter");
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p2.sku);

  // an unknown barcode still opens the unknown-barcode panel
  await page.waitForTimeout(100);
  const unknown = `8861${String(Date.now()).slice(-9)}`;
  await input.fill(unknown);
  await input.press("Enter");
  await expect(page.getByTestId("unknown-barcode")).toBeVisible();
});
