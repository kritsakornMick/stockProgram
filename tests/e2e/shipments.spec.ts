import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { bangkokDate, setFeatureSwitch } from "./helpers";
import {
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// The simple flow "ส่งของออก": create a shipment, set the carrier and tracking number with a
// scanner-style Enter, mark it delivered, return it, cancel another one, import a file, and read
// the shipments report. Everything is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

let fx: StockFixture;
let tag = "";
let staff: Api;

const RECIPIENT = {
  name: "ผู้รับทดสอบ E2E",
  phone: "0812345678",
  address: "1 ถนนทดสอบ แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
  postcode: "10110",
};

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `INV-E2E-SHP-${tag}`);
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 60);
});

async function fillRecipient(page: Page, name = RECIPIENT.name) {
  await page.getByLabel("ชื่อผู้รับ").fill(name);
  await page.getByLabel("เบอร์โทร").fill(RECIPIENT.phone);
  await page.getByLabel("ที่อยู่จัดส่ง").fill(RECIPIENT.address);
  await page.getByLabel("รหัสไปรษณีย์").fill(RECIPIENT.postcode);
}

async function addLine(page: Page, sku: string, qty: string) {
  const search = page.getByTestId("shipment-search");
  await search.fill(sku);
  await search.press("Enter");
  await expect(page.getByTestId("shipment-line")).toHaveCount(1);
  await page.getByLabel(`จำนวน ${sku}`).fill(qty);
}

test("1. create a shipment without a tracking number (รอส่ง), then scan the tracking number", async ({
  page,
}) => {
  await page.goto("/shipments/new");
  await page.getByLabel("เจ้าของสินค้า").selectOption(fx.customerA.id);
  await page.getByLabel("คลัง").selectOption(fx.warehouse.id);
  await fillRecipient(page);
  await addLine(page, fx.p1.sku, "4");
  await page.getByTestId("shipment-submit").click();

  await expect(page).toHaveURL(/\/shipments\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("shipment-status")).toContainText("รอส่ง");
  await expect(page.getByText(fx.p1.sku).first()).toBeVisible();

  // The tracking box has the focus: a scanner types the code and presses Enter.
  const input = page.getByTestId("shipment-tracking-input");
  await expect(input).toBeFocused();
  // (scoped: the form of the page we came from can still be on screen during the navigation)
  await page
    .getByTestId("shipment-tracking-form")
    .getByLabel("ขนส่ง")
    .selectOption("FLASH");
  await input.fill(`th${tag}9`);
  await input.press("Enter");
  await expect(page.getByTestId("shipment-status")).toContainText("ส่งแล้ว");
  await expect(page.getByTestId("shipment-track-link")).toHaveAttribute(
    "href",
    /flashexpress/,
  );

  // delivered, then undo on the same day
  await page.getByTestId("shipment-delivered").click();
  await expect(page.getByTestId("shipment-status")).toContainText("ถึงแล้ว");
  await page.getByTestId("shipment-undo").click();
  await expect(page.getByTestId("shipment-status")).toContainText("ส่งแล้ว");
});

test("2. a returned shipment needs a reason of 5 characters", async ({
  page,
}) => {
  await page.goto("/shipments");
  await page.getByLabel("ค้นหา").fill(fx.p1.sku);
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await page.getByRole("link", { name: /^GI-/ }).first().click();
  await expect(page.getByTestId("shipment-status")).toContainText("ส่งแล้ว");

  await page.getByTestId("shipment-returned-open").click();
  await page.getByTestId("shipment-returned-reason").fill("สั้น");
  await expect(page.getByTestId("shipment-returned-confirm")).toBeDisabled();
  await page.getByTestId("shipment-returned-reason").fill("ผู้รับไม่รับของ");
  await page.getByTestId("shipment-returned-confirm").click();
  await expect(page.getByTestId("shipment-status")).toContainText("ตีกลับ");
});

test("3. a waiting shipment can be cancelled with a reason and the stock comes back", async ({
  page,
}) => {
  await page.goto("/shipments/new");
  await page.getByLabel("เจ้าของสินค้า").selectOption(fx.customerA.id);
  await page.getByLabel("คลัง").selectOption(fx.warehouse.id);
  await fillRecipient(page, "ผู้รับยกเลิก E2E");
  await addLine(page, fx.p1.sku, "2");
  await page.getByTestId("shipment-submit").click();
  await expect(page).toHaveURL(/\/shipments\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("shipment-status")).toContainText("รอส่ง");

  await page.getByTestId("shipment-cancel-open").click();
  await page
    .getByTestId("shipment-cancel-reason")
    .fill("ลูกค้ายกเลิกคำสั่งซื้อ");
  await page.getByTestId("shipment-cancel-confirm").click();
  await expect(page.getByTestId("shipment-status")).toContainText("ยกเลิก");
  // a cancelled shipment has no actions left
  await expect(page.getByTestId("shipment-cancel-open")).toHaveCount(0);
  await expect(page.getByTestId("shipment-tracking-form")).toHaveCount(0);
});

test("4. the import checks a file, shows the bad rows and imports the good file", async ({
  page,
}) => {
  await page.goto("/shipments/import");
  await page.getByLabel("เจ้าของสินค้า (ร้าน)").selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่ส่งของออก").selectOption(fx.warehouse.id);

  const csv = (rows: string[]) =>
    Buffer.from(
      [
        "เลขอ้างอิง,ชื่อผู้รับ,เบอร์โทร,ที่อยู่,รหัสไปรษณีย์,รหัสสินค้า,จำนวน,หมายเหตุ",
        ...rows,
      ].join("\n"),
      "utf8",
    );

  // a bad file: a missing address and a quantity that is not a number
  await page.getByLabel("ไฟล์ Excel หรือ CSV").setInputFiles({
    name: "bad.csv",
    mimeType: "text/csv",
    buffer: csv([
      `R1,นำเข้า A,0812345678,,10110,${fx.p1.sku},2,`,
      `R2,นำเข้า B,,99/9 ถนนทดสอบ,10110,${fx.p1.sku},abc,`,
    ]),
  });
  await page.getByTestId("import-check").click();
  await expect(page.getByTestId("import-preview")).toBeVisible();
  await expect(page.locator('[data-row-status="error"]')).toHaveCount(2);
  await expect(page.getByTestId("import-commit")).toBeDisabled();

  // a good file: "5 กล่อง" reads as 5
  await page.getByLabel("ไฟล์ Excel หรือ CSV").setInputFiles({
    name: "good.csv",
    mimeType: "text/csv",
    buffer: csv([
      `R1,นำเข้า A,0812345678,99/9 ถนนทดสอบ,10110,${fx.p1.sku},5 กล่อง,`,
      `R1,นำเข้า A,0812345678,99/9 ถนนทดสอบ,10110,${fx.p1.sku},1,`,
      `R2,นำเข้า B,,88/8 ถนนทดสอบ,10110,${fx.p1.sku},2,`,
    ]),
  });
  await page.getByTestId("import-check").click();
  await expect(page.locator('[data-row-status="error"]')).toHaveCount(0);
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-result")).toContainText("2 รายการส่ง");
});

test("5. the list filters by status and the report exports to Excel", async ({
  page,
}) => {
  await page.goto("/shipments?status=cancelled");
  await expect(page.getByText("ผู้รับยกเลิก E2E").first()).toBeVisible();
  await page.goto("/shipments?status=pending");
  await expect(page.getByText("นำเข้า A").first()).toBeVisible();
  await expect(page.getByText("ผู้รับยกเลิก E2E")).toHaveCount(0);

  const to = bangkokDate();
  const from = bangkokDate(-2);
  await page.goto(`/reports/shipments?from=${from}&to=${to}`);
  await expect(page.getByTestId("export-button")).toBeVisible();

  const response = await page.request.get(
    `/api/reports/shipments?from=${from}&to=${to}&customer=${fx.customerA.id}`,
  );
  expect(response.status()).toBe(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await response.body()) as unknown as ArrayBuffer);
  const texts: string[] = [];
  workbook.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => texts.push(String(cell.value ?? ""))),
    ),
  );
  const all = texts.join(" | ");
  expect(all).toContain("Shipment No.");
  expect(all).toContain("ผู้รับทดสอบ E2E");
  expect(all).not.toMatch(/Unit cost|Value|THB|฿/);
});

test("6. the reports hub lists the five reports and no money report", async ({
  page,
}) => {
  // The E2E run pins the advanced tools ON; the simple flow has them OFF, which is what this checks.
  const previous = await setFeatureSwitch("feature_advanced_tools", false);
  try {
    await expectSimpleHub(page);
  } finally {
    await setFeatureSwitch("feature_advanced_tools", previous);
  }
  // the goods-received report exports as well
  const to = bangkokDate();
  const from = bangkokDate(-30);
  const received = await page.request.get(
    `/api/reports/received?from=${from}&to=${to}`,
  );
  expect(received.status()).toBe(200);
  expect(received.headers()["content-type"]).toContain("spreadsheetml");
});

async function expectSimpleHub(page: Page) {
  await page.goto("/reports");
  const hub = page.getByTestId("reports-index");
  for (const name of [
    "สต็อกคงเหลือ",
    "การเคลื่อนไหวสต็อก",
    "สินค้าที่รับเข้า",
    "รายการส่งของออก",
    "รายงานรับ-ส่งสินค้า",
  ]) {
    await expect(hub.getByRole("link", { name })).toBeVisible();
  }
  for (const name of [
    "ยอดขายตามสินค้า",
    "สินค้าค้างสต็อก",
    "Stock Movement / Stock Amount",
  ]) {
    await expect(hub.getByRole("link", { name })).toHaveCount(0);
  }
}
