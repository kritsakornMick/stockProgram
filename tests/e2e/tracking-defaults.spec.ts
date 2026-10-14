import { expect, test, type Page } from "@playwright/test";

import { connectDb } from "../../scripts/lib/db";
import { storageStatePath } from "./auth-state";
import { openMoreFields, setFeatureSwitch } from "./helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Two fixes (the reviewer runs this suite after `npm run seed:dev`):
//  1. The new-product form shows the chosen customer's tracking defaults and sends only the boxes
//     the user changed, so the database fills the rest.
//  2. Quick receive handles serial products itself (no detour through the invoice receipt page).
// Every record is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let tag = "";
let fx: StockFixture;
let plain: { id: string; code: string };
let tracked: { id: string; code: string };
// serial_default_new_products as the dev database has it (the test must not change it)
let serialSetting = false;
// Serial numbers are off in the dev database (owner decision 2026-10-13). This file tests the
// serial boxes and serial quick receive, so the switch is on for the file and put back afterwards.
// It must be on BEFORE the fixture is made: a product cannot track serials while it is off.
let previousSerials = false;

async function dbOne<T>(text: string, values: unknown[] = []): Promise<T> {
  const db = await connectDb();
  try {
    return (await db.query(text, values)).rows[0] as T;
  } finally {
    await db.end();
  }
}

test.beforeAll(async ({}, testInfo) => {
  previousSerials = await setFeatureSwitch("feature_serials", true);
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  // customer A: nothing tracked by default, serial explicitly off
  plain = await dbOne(
    `insert into public.customers (code, name, default_track_lots, default_track_expiry, default_track_serial)
     values ($1, 'ร้านไม่ติดตาม (E2E)', false, false, false) returning id, code`,
    [`E2E-DP-${tag}`],
  );
  // customer B: lots + expiry on, serial follows the app setting
  tracked = await dbOne(
    `insert into public.customers (code, name, default_track_lots, default_track_expiry, default_track_serial)
     values ($1, 'ร้านติดตามล็อต (E2E)', true, true, null) returning id, code`,
    [`E2E-DT-${tag}`],
  );
  const setting = await dbOne<{ value: unknown }>(
    "select value from public.app_settings where key = 'serial_default_new_products'",
  );
  serialSetting = setting.value === true;
});

test.afterAll(async () => {
  await setFeatureSwitch("feature_serials", previousSerials);
});

async function productFlags(sku: string) {
  return dbOne<{
    track_lots: boolean;
    track_expiry: boolean;
    track_serial: boolean;
  }>(
    "select track_lots, track_expiry, track_serial from public.products where sku = $1",
    [sku],
  );
}

// The label of the customer option that starts with the code (the list also shows the name).
async function customerLabel(page: Page, code: string) {
  const labels = await page
    .getByLabel("เจ้าของสินค้า")
    .locator("option")
    .allTextContents();
  const found = labels.find((text) => text.startsWith(`${code} ·`));
  if (!found) throw new Error(`customer ${code} is not in the list`);
  return found;
}

test("new product form: the boxes show the customer's defaults, follow a change of customer, and nothing is sent unless changed", async ({
  page,
}) => {
  await page.goto("/products/new");
  await openMoreFields(page);
  const lots = page.getByLabel("ติดตามล็อต", { exact: true });
  const expiry = page.getByLabel("ติดตามวันหมดอายุ (BBD)");
  const serial = page.getByLabel("ติดตามเลขประจำเครื่อง (Serial)");

  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, plain.code) });
  await expect(lots).not.toBeChecked();
  await expect(expiry).not.toBeChecked();
  await expect(serial).not.toBeChecked();

  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, tracked.code) });
  await expect(lots).toBeChecked();
  await expect(expiry).toBeChecked();
  if (serialSetting) await expect(serial).toBeChecked();
  else await expect(serial).not.toBeChecked();

  // Leave every box alone: the saved product has exactly the customer's defaults.
  const sku = `E2E-DEF-${tag}`;
  await page.getByLabel("รหัสสินค้า (ใช้เป็นบาร์โค้ด)").fill(sku);
  await page.getByLabel("ชื่อสินค้า").fill("สินค้าตามค่าเริ่มต้น (E2E)");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  expect(await productFlags(sku)).toEqual({
    track_lots: true,
    track_expiry: true,
    track_serial: serialSetting,
  });
});

test("new product form: a changed box is saved as chosen, and changing the customer resets the boxes", async ({
  page,
}) => {
  await page.goto("/products/new");
  await openMoreFields(page);
  const serial = page.getByLabel("ติดตามเลขประจำเครื่อง (Serial)");

  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, plain.code) });
  await serial.check();
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, tracked.code) });
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, plain.code) });
  // the earlier change was forgotten when the customer changed
  await expect(serial).not.toBeChecked();

  await serial.check();
  const sku = `E2E-CHG-${tag}`;
  await page.getByLabel("รหัสสินค้า (ใช้เป็นบาร์โค้ด)").fill(sku);
  await page.getByLabel("ชื่อสินค้า").fill("สินค้าที่แก้ค่า (E2E)");
  await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  expect(await productFlags(sku)).toEqual({
    track_lots: false,
    track_expiry: false,
    track_serial: true,
  });
});

test("unknown barcode panel: the create tab shows the customer's defaults and an untouched product follows them", async ({
  page,
}) => {
  const barcode = `8851${String(Date.now()).slice(-9)}`;
  await page.goto(`/receiving/quick?code=${barcode}`);
  const warehouse = page.getByTestId("quick-warehouse");
  if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);
  await expect(page.getByTestId("unknown-barcode")).toBeVisible();
  await page
    .getByLabel("เจ้าของสินค้า")
    .selectOption({ label: await customerLabel(page, tracked.code) });
  await page.getByRole("tab", { name: "สร้างสินค้าใหม่" }).click();
  await page.getByLabel("รหัสสินค้า (Material Code)").fill(`E2E-QC-${tag}`);
  await page.getByLabel("ชื่อสินค้า").fill("สินค้าสร้างหน้าสแกน (E2E)");
  await page.getByText("เพิ่มเติม (ขนาดลัง").click();
  await expect(page.getByLabel("ติดตามล็อต", { exact: true })).toBeChecked();
  await page.getByTestId("create-save").click();
  await expect(page.getByTestId("product-sku")).toHaveText(`E2E-QC-${tag}`);
  expect(await productFlags(`E2E-QC-${tag}`)).toEqual({
    track_lots: true,
    track_expiry: true,
    track_serial: serialSetting,
  });
});

test("quick receive: a serial product is received with scanned manufacturer serials (a repeat turns red), then with generated serials and labels", async ({
  page,
}) => {
  await page.goto("/receiving/quick");
  const warehouse = page.getByTestId("quick-warehouse");
  if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);

  const scan = page.getByTestId("scan-input");
  await scan.fill(fx.p3.sku);
  await scan.press("Enter");
  // no detour to another page: the product opens in the quick form
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p3.sku);
  await expect(page.getByText("กรุณารับที่หน้า")).toHaveCount(0);

  await page.locator("#quick-qty").fill("3");
  await expect(page.getByTestId("quick-save")).toBeDisabled();
  const serialScan = page.getByTestId("serial-scan");
  const one = `E2E-SN-${tag}-1`;
  const two = `E2E-SN-${tag}-2`;
  const three = `E2E-SN-${tag}-3`;
  for (const value of [one, two]) {
    await serialScan.fill(value);
    await serialScan.press("Enter");
  }
  // the same serial again: red message, not added twice
  await serialScan.fill(two);
  await serialScan.press("Enter");
  await expect(page.getByTestId("serial-problem")).toContainText(two);
  await expect(page.getByTestId("serial-count")).toContainText("2 จาก 3");
  await expect(page.getByTestId("serial-list").locator("li")).toHaveCount(2);
  await expect(page.getByTestId("quick-save")).toBeDisabled();

  await serialScan.fill(three);
  await serialScan.press("Enter");
  await expect(page.getByTestId("serial-count")).toContainText("3 จาก 3");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+3");

  const rows = await dbOne<{ n: string }>(
    "select count(*) as n from public.serials where product_id = $1 and source = 'manufacturer' and status = 'in_stock'",
    [fx.p3.id],
  );
  expect(Number(rows.n)).toBe(3);

  // the same serial again: the database refuses (SERIAL_EXISTS), shown in red
  await scan.fill(fx.p3.sku);
  await scan.press("Enter");
  await page.locator("#quick-qty").fill("1");
  await serialScan.fill(one);
  await serialScan.press("Enter");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText(
    "มี Serial เหล่านี้อยู่ในระบบแล้ว",
  );

  // generated serials and a label link
  await page.getByLabel("ให้ระบบสร้าง Serial ให้").check();
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+1");
  await expect(page.getByTestId("print-serials")).toContainText(
    "พิมพ์ฉลาก Serial 1 ดวง",
  );
});

test("receiving never points to the invoice page while that feature is switched off", async ({
  page,
}) => {
  // Global setup turns the switch on for the suite; this test turns it off itself and puts it back.
  const before = await setFeatureSwitch("feature_invoice_receiving", false);
  try {
    await page.goto("/receiving/quick");
    await expect(page.getByTestId("scan-input")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "รับตาม Invoice" }),
    ).toHaveCount(0);
    await expect(page.getByText("กรุณารับที่หน้า")).toHaveCount(0);
  } finally {
    await setFeatureSwitch("feature_invoice_receiving", before);
  }
});
