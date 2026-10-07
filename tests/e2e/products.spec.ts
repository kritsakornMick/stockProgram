import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";

test.use({ storageState: storageStatePath("STAFF") });

// Unique per run and per project so desktop and mobile never collide. Removed by global teardown.
const sku = (project: string) =>
  `E2E-${project.slice(0, 3).toUpperCase()}-${Date.now()}`;

test("staff search and filter the product list", async ({ page }) => {
  await page.goto("/products");
  await expect(
    page.getByRole("heading", { name: "สินค้า", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("A-001").first()).toBeVisible();

  await page.getByLabel("ค้นหา").fill("90010001");
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await expect(page).toHaveURL(/q=90010001/);
  await expect(page.getByText("90010001").first()).toBeVisible();
  await expect(page.getByText("A-001")).toHaveCount(0);

  // Search by name text, and a search without matches shows the empty state.
  await page.getByLabel("ค้นหา").fill("แซลมอน");
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await expect(page.getByText("90010001").first()).toBeVisible();

  await page.getByLabel("ค้นหา").fill("zzzz-no-such-product");
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await expect(page.getByText("ไม่พบสินค้าตามเงื่อนไขที่เลือก")).toBeVisible();
});

test("a brand-owner product without explicit flags follows the customer defaults, then gets a pack size and a label", async ({
  page,
}, testInfo) => {
  const newSku = sku(testInfo.project.name);

  await page.goto("/products/new");
  const options = await page
    .getByLabel("เจ้าของสินค้า")
    .locator("option")
    .allTextContents();
  const brand = options.find((text) => text.startsWith("BRAND-DEMO"));
  expect(brand).toBeTruthy();
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: brand as string });
  await page.getByLabel("รหัสสินค้า (Material Code)").fill(newSku);
  await page.getByLabel("ชื่อสินค้า").fill("อาหารแมวทดสอบ (E2E)");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();

  // The product page: lots + expiry on, serial off (customer defaults), QR code shown.
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  await expect(page.getByText(newSku).first()).toBeVisible();
  const detail = page.locator("dl");
  await expect(
    detail.getByText("ติดตามล็อต").locator("xpath=following-sibling::dd"),
  ).toHaveText("เปิด");
  await expect(
    detail
      .getByText("ติดตามวันหมดอายุ (BBD)")
      .locator("xpath=following-sibling::dd"),
  ).toHaveText("เปิด");
  await expect(
    detail.getByText("ติดตาม Serial").locator("xpath=following-sibling::dd"),
  ).toHaveText("ปิด");
  await expect(page.getByTestId("product-qr-code")).toHaveText(
    /^P-[0-9A-HJKMNP-TV-Z]{8}$/,
  );

  // Add a CS pack size on the edit page; it shows on the product page.
  await page.getByRole("link", { name: "แก้ไข" }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByLabel("รหัสหน่วย").fill("cs");
  await page.getByLabel("ชื่อหน่วย").fill("ลัง");
  await page.getByLabel("จำนวน EA ต่อหน่วย").fill("24");
  await page.getByRole("button", { name: "บันทึกหน่วยบรรจุ" }).click();
  await expect(page.getByTestId("pack-size-row")).toContainText("CS");
  await expect(page.getByTestId("pack-size-row")).toContainText("= 24 EA");

  await page.goBack();
  await page.reload();
  await expect(page.getByTestId("pack-size")).toContainText("= 24 EA");

  // A lot with a BBD can be added (the product tracks expiry).
  await page.getByLabel("เลขล็อต").fill("E2E-LOT-1");
  await page.getByLabel("BBD / วันหมดอายุ").fill("2027-12-31");
  await page.getByRole("button", { name: "เพิ่มล็อต" }).click();
  await expect(page.getByText("E2E-LOT-1")).toBeVisible();

  // The label page renders the QR as an SVG with the SKU text.
  await page.getByRole("link", { name: "พิมพ์ฉลาก" }).click();
  await expect(page).toHaveURL(/\/labels\/products\?ids=/);
  await expect(page.getByTestId("qr-svg").first().locator("svg")).toBeVisible();
  await expect(page.getByTestId("label").first()).toContainText(newSku);
  await expect(page.getByTestId("label-count")).toHaveText(/1 ดวง/);
});

test("the customer cannot be changed after creation, and duplicate SKUs are refused", async ({
  page,
}, testInfo) => {
  const newSku = sku(testInfo.project.name);

  await page.goto("/products/new");
  const options = await page
    .getByLabel("เจ้าของสินค้า")
    .locator("option")
    .allTextContents();
  const shop = options.find((text) => text.startsWith("SHOP-A"));
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: shop as string });
  await page.getByLabel("รหัสสินค้า (Material Code)").fill(newSku);
  await page.getByLabel("ชื่อสินค้า").fill("สินค้าทดสอบ (E2E)");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

  // Edit page: the customer is read-only.
  await page.getByRole("link", { name: "แก้ไข" }).click();
  await expect(page.locator("#customer-readonly")).toBeDisabled();

  // The same SKU for the same customer is refused with a field error.
  await page.goto("/products/new");
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: shop as string });
  await page.getByLabel("รหัสสินค้า (Material Code)").fill(newSku);
  await page.getByLabel("ชื่อสินค้า").fill("ซ้ำ");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(
    page.getByText("เจ้าของสินค้านี้มีรหัสสินค้านี้อยู่แล้ว"),
  ).toBeVisible();
});

test("the form shows field errors in Thai", async ({ page }) => {
  await page.goto("/products/new");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page.getByText("กรุณากรอกรหัสสินค้า")).toBeVisible();
  await expect(page.getByText("กรุณากรอกชื่อสินค้า")).toBeVisible();
  await expect(page.getByText("รหัสไม่ถูกต้อง")).toBeVisible();
});
