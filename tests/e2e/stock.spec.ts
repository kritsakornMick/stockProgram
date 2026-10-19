import ExcelJS from "exceljs";
import { expect, test, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { openMoreFields, setFeatureSwitch } from "./helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 2 flows, in one story per fixture: receive against an invoice, issue by FEFO, report,
// export, move, adjust, stock card and stock import. The tests share state, so they run in order.
// Every record is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });

const today = () =>
  new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const yesterday = () =>
  new Date(Date.now() + 7 * 3_600_000 - 24 * 3_600_000)
    .toISOString()
    .slice(0, 10);

let fx: StockFixture;
let tag = "";
let invoice = "";
let deliveryDoc = "";
let receiptId = "";
let issueId = "";
// Serial numbers are off in the dev database (owner decision 2026-10-13). The serial story below
// needs them, so the switch is on for this file and put back afterwards. It must be on BEFORE the
// fixture is made: a product cannot track serials while the switch is off.
let previousSerials = false;

test.beforeAll(async ({}, testInfo) => {
  previousSerials = await setFeatureSwitch("feature_serials", true);
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  invoice = `INV-E2E-${tag}`;
  deliveryDoc = `DO-E2E-${tag}`;
  fx = await createStockFixture(tag);
});

test.afterAll(async () => {
  await setFeatureSwitch("feature_serials", previousSerials);
});

async function scan(page: Page, code: string) {
  const input = page.getByTestId("scan-input");
  await input.fill(code);
  await input.press("Enter");
}

test("receiving against an invoice: expected list, scan, reconciliation, close and print", async ({
  page,
}) => {
  await page.goto("/receiving/new");
  await page
    .getByRole("combobox", { name: "เจ้าของสินค้า" })
    .selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่รับเข้า").selectOption(fx.warehouse.id);
  await page.getByLabel("เลขที่ Invoice เจ้าของสินค้า").fill(invoice);
  await openMoreFields(page);
  await page.getByLabel("กิจกรรม/แคมเปญ").fill("Pet Expo E2E");
  await page.getByRole("button", { name: "สร้างใบรับสินค้า" }).click();
  await expect(page).toHaveURL(/\/receiving\/[0-9a-f-]{36}$/);
  receiptId = page.url().split("/").pop() as string;

  // The expected list from the invoice: two lines (the first in cases).
  await page.getByLabel("รหัสสินค้า แถว 1").fill(fx.p1.sku);
  await page.getByLabel("จำนวน แถว 1").fill("2");
  await page.getByLabel("หน่วยนับ แถว 1", { exact: true }).fill("cs");
  await page.getByRole("button", { name: "เพิ่มแถว" }).click();
  await page.getByLabel("รหัสสินค้า แถว 2").fill(fx.p2.sku);
  await page.getByLabel("จำนวน แถว 2").fill("100");
  await page.getByLabel("เลขล็อต แถว 2").fill("LOT-A");
  await page.getByLabel("BBD แถว 2").fill("2027-12-31");
  await page.getByRole("button", { name: "บันทึกรายการตาม Invoice" }).click();
  await expect(
    page.getByText("บันทึกรายการตาม Invoice 2 รายการ"),
  ).toBeVisible();

  // Receive 2 CS of the first product: +48 EA, reconciled.
  await scan(page, fx.p1.qr);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
  await page.getByRole("button", { name: /^CS/ }).click();
  await page.getByLabel("จำนวน", { exact: true }).fill("2");
  await expect(page.getByTestId("entry-ea")).toHaveText("2 CS = 48 EA");
  await page.getByTestId("receive-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+48");
  await expect(page.getByTestId("result-band")).toContainText("คงเหลือ 48");
  await expect(
    page.locator('[data-testid="reconciliation"] [data-status="ok"]'),
  ).toContainText(fx.p1.sku);

  // The second product: 60 of the expected 100 (lot and BBD are prefilled from the invoice).
  await scan(page, fx.p2.qr);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p2.sku);
  await expect(page.locator("#receive-lot")).toHaveValue("LOT-A");
  await expect(page.locator("#receive-expiry")).toHaveValue("2027-12-31");
  await page.getByLabel("จำนวน", { exact: true }).fill("60");
  await page.getByTestId("receive-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+60");
  await expect(
    page.locator('[data-testid="reconciliation"] [data-status="short"]'),
  ).toContainText(fx.p2.sku);

  // A second lot of the same product with an earlier BBD (it is not on the invoice). The same code
  // is scanned again right after saving, with no wait: the save finished the previous scan, so it
  // must be accepted whatever the clock says (Phase 2 review MINOR-5).
  await scan(page, fx.p2.qr);
  await page.locator("#receive-lot").fill("LOT-B");
  await page.locator("#receive-expiry").fill("2027-06-30");
  await page.getByLabel("จำนวน", { exact: true }).fill("40");
  await page.getByTestId("receive-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+40");
  await expect(
    page.locator('[data-testid="reconciliation"] [data-status="unexpected"]'),
  ).toContainText("LOT-B");

  // A product of another merchant is refused with a red error and the flow does not advance.
  await scan(page, fx.pb.qr);
  await expect(page.getByTestId("result-band")).toContainText(
    "ไม่ใช่ของใบรับนี้",
  );
  await expect(page.getByTestId("receive-form")).toHaveCount(0);

  // Closing asks for a note because the receipt differs from the invoice.
  await page.getByRole("button", { name: "ปิดใบรับ" }).click();
  const panel = page.getByTestId("close-panel");
  await expect(panel.getByTestId("close-differences")).toContainText(fx.p2.sku);
  await expect(panel.getByTestId("close-confirm")).toBeDisabled();
  await panel
    .getByLabel("หมายเหตุอธิบายความต่าง")
    .fill("ขาด 40 ชิ้น ผู้ผลิตส่งตามมา");
  await panel.getByTestId("close-confirm").click();
  await expect(page.getByText("ปิดแล้ว").first()).toBeVisible();

  // The goods received note shows the invoice number and the difference.
  await page.goto(`/receiving/${receiptId}/print`);
  await expect(page.getByTestId("document-no")).toHaveText(/^GR-\d{8}-\d{4,}$/);
  await expect(page.getByText(invoice).first()).toBeVisible();
  await expect(page.getByTestId("print-differences")).toContainText(fx.p2.sku);
  await expect(page.getByTestId("print-lines")).toContainText(fx.p1.sku);
});

test("a serial product is received with generated serials, labels print and the serial can be found", async ({
  page,
}) => {
  await page.goto("/receiving/new");
  await page
    .getByRole("combobox", { name: "เจ้าของสินค้า" })
    .selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่รับเข้า").selectOption(fx.warehouse.id);
  await page.getByRole("button", { name: "สร้างใบรับสินค้า" }).click();
  await expect(page).toHaveURL(/\/receiving\/[0-9a-f-]{36}$/);

  await scan(page, fx.p3.qr);
  await expect(page.getByTestId("product-sku")).toHaveText(fx.p3.sku);
  // Without serials the save button stays disabled; ask the system to generate them.
  await page.getByLabel("จำนวน", { exact: true }).fill("3");
  await expect(page.getByTestId("receive-save")).toBeDisabled();
  await page.getByLabel("ให้ระบบสร้าง Serial ให้").check();
  await page.getByTestId("receive-save").click();
  await expect(page.getByTestId("result-band")).toContainText("+3");

  const printLink = page.getByTestId("print-serials");
  await expect(printLink).toContainText("พิมพ์ฉลาก Serial 3 ดวง");
  const href = (await printLink.getAttribute("href")) ?? "";
  const numbers = decodeURIComponent(href.split("numbers=")[1] ?? "").split(
    ",",
  );
  expect(numbers).toHaveLength(3);
  for (const number of numbers)
    expect(number).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{8}$/);

  await printLink.click();
  await expect(page.getByTestId("label")).toHaveCount(3);

  await page.goto(`/serials?q=${numbers[0]}`);
  const result = page.getByTestId("serial-results");
  await expect(result).toContainText(fx.p3.sku);
  await expect(result).toContainText("อยู่ในสต็อก");
  await expect(result).toContainText("รับเข้า");
});

test("goods issue follows FEFO, closes with a delivery document, and the client report shows every field", async ({
  page,
}) => {
  await page.goto("/issues/new");
  await page
    .getByRole("combobox", { name: "เจ้าของสินค้า" })
    .selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่เบิก").selectOption(fx.warehouse.id);
  await openMoreFields(page);
  await page.getByLabel("กิจกรรม/แคมเปญ").fill("Pet Expo E2E");
  await page.getByLabel("ปลายทาง").fill("Booth E2E");
  await page.getByRole("button", { name: "สร้างใบเบิก/ส่งสินค้าออก" }).click();
  await expect(page).toHaveURL(/\/issues\/[0-9a-f-]{36}$/);
  issueId = page.url().split("/").pop() as string;

  // FEFO: the lot with the earlier BBD (LOT-B) is suggested first.
  await scan(page, fx.p2.qr);
  await page.getByLabel("จำนวนที่เบิก").fill("10");
  const rows = page.getByTestId("fefo-row");
  await expect(rows.first()).toContainText("LOT-B");
  await page.getByTestId("issue-confirm-fefo").click();
  await expect(page.getByTestId("result-band")).toContainText("ออก −10");

  // One case of the first product.
  await scan(page, fx.p1.qr);
  await page.getByRole("button", { name: /^CS/ }).click();
  await page.getByLabel("จำนวนที่เบิก").fill("1");
  await expect(page.getByTestId("fefo-row")).toHaveCount(1);
  await page.getByTestId("issue-confirm-fefo").click();
  await expect(page.getByTestId("result-band")).toContainText("ออก −24");

  // Close: the delivery document and date are required.
  await page.getByRole("button", { name: "ปิดใบเบิก", exact: true }).click();
  const panel = page.getByTestId("close-issue-panel");
  await panel.getByTestId("close-issue-confirm").click();
  await expect(panel).toContainText("ต้องระบุวันที่ส่งและเลขที่เอกสารการส่ง");
  await panel.getByLabel("เลขที่เอกสารการส่ง (Delivery Doc)").fill(deliveryDoc);
  await panel.getByLabel("วันที่ส่ง").fill(today());
  await panel.getByTestId("close-issue-confirm").click();
  await expect(page.getByText("ปิดแล้ว").first()).toBeVisible();

  // The delivery note prints with signature boxes.
  await page.goto(`/issues/${issueId}/print`);
  await expect(page.getByText(deliveryDoc).first()).toBeVisible();

  // The client report: one receive row and one issue row of the first product, every field filled.
  await page.goto(
    `/reports/client?customer=${fx.customerA.id}&from=${yesterday()}&to=${today()}`,
  );
  const table = page.getByTestId("client-movements");
  await expect(table.locator("tbody tr")).toHaveCount(6);
  const receiveRow = table
    .locator("tbody tr", { hasText: fx.p1.sku })
    .filter({ hasText: "รับเข้า" });
  await expect(receiveRow).toHaveCount(1);
  await expect(receiveRow).toContainText("+48");
  await expect(receiveRow).toContainText("Pet Expo E2E");
  await expect(receiveRow).toContainText(invoice);
  await expect(receiveRow).toContainText(fx.p1.name);
  const issueRow = table
    .locator("tbody tr", { hasText: fx.p1.sku })
    .filter({ hasText: "ส่งออก" });
  await expect(issueRow).toHaveCount(1);
  await expect(issueRow).toContainText("−24");
  await expect(issueRow).toContainText(deliveryDoc);
  await expect(issueRow).toContainText("Pet Expo E2E");
  await expect(issueRow).toContainText(/GI-\d{8}-\d{4,}/);

  // The stock amount tab.
  await page.goto(
    `/reports/client?tab=stock&customer=${fx.customerA.id}&asOf=${today()}`,
  );
  await expect(page.getByTestId("client-stock")).toContainText(fx.p1.sku);
  await expect(page.getByTestId("client-stock")).toContainText("LOT-B");
});

test("the Excel export of the client report opens with exceljs and has the client's headers", async ({
  page,
}) => {
  const response = await page.request.get(
    `/api/reports/client/movements?customer=${fx.customerA.id}&from=${yesterday()}&to=${today()}`,
  );
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-disposition"]).toMatch(
    /filename="stock-movement_E2E-A-[A-Z0-9]+_\d{8}-\d{8}\.xlsx"/,
  );

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    (await response.body()) as unknown as ExcelJS.Buffer,
  );
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("no sheet");
  const headers: string[] = [];
  sheet
    .getRow(5)
    .eachCell((cell) =>
      headers.push(String(cell.value).split("\n")[0] as string),
    );
  expect(headers.slice(0, 9)).toEqual([
    "Material Code",
    "Material Description",
    "BBD",
    "Qty in EA",
    "Activity",
    "Date of receive",
    "Invoice number from the brand owner",
    "Date of delivery",
    "Delivery document",
  ]);
  expect(sheet.rowCount).toBe(5 + 6);
  const issueRow = sheet
    .getRows(6, 6)
    ?.find(
      (row) =>
        row.getCell(9).value === deliveryDoc &&
        row.getCell(1).value === fx.p1.sku,
    );
  expect(issueRow?.getCell(4).value).toBe(-24);
  expect(typeof issueRow?.getCell(4).value).toBe("number");
});

test("move, adjust, stock list and stock card agree", async ({ page }) => {
  // P1 has 24 EA at RECEIVING (48 received, 24 issued).
  await page.goto("/scan/move");
  await scan(page, fx.receiving.qr);
  await expect(page.getByTestId("move-source")).toHaveText(fx.receiving.code);
  await scan(page, fx.p1.qr);
  await expect(page.getByTestId("move-product")).toContainText(fx.p1.sku);
  await page.getByLabel("จำนวนที่ย้าย").fill("2");
  await scan(page, fx.s1.qr);
  await expect(page.getByTestId("move-destination")).toHaveText(fx.s1.code);
  await page.getByTestId("move-confirm").click();
  await expect(page.getByTestId("result-band")).toContainText("ย้าย 2");

  // Adjust −1 at S1 with a reason.
  await page.goto("/stock/adjust");
  await scan(page, fx.p1.qr);
  await page.getByRole("button", { name: /S1/ }).click();
  await expect(page.getByTestId("adjust-current")).toContainText("2");
  await page.getByRole("textbox", { name: "จำนวนที่ปรับ" }).fill("1");
  await page.locator("#adjust-reason").selectOption("count_mismatch");
  await expect(page.getByTestId("adjust-resulting")).toContainText("1");
  await page.getByTestId("adjust-confirm").click();
  await expect(page.getByTestId("result-band")).toContainText("ปรับยอด −1");

  // 22 at RECEIVING + 1 at S1 = 23.
  await page.goto(
    `/stock?customer=${fx.customerA.id}&q=${encodeURIComponent(fx.p1.sku)}`,
  );
  await expect(page.getByTestId("stock-totals")).toContainText("23");
  // the product has a thumbnail: its photo, or the box icon when it has none
  await expect(
    page
      .locator(`[data-testid="stock-product-row"][data-sku="${fx.p1.sku}"]`)
      .getByTestId("product-thumb"),
  ).toBeVisible();

  await page.goto(`/products/${fx.p1.id}?tab=stock`);
  await expect(page.getByTestId("product-stock-total")).toHaveText("23");

  // The stock card runs from opening to closing.
  await page.goto(
    `/products/${fx.p1.id}?tab=card&from=${yesterday()}&to=${today()}`,
  );
  await expect(page.getByTestId("card-opening")).toHaveText("0");
  await expect(page.getByTestId("card-closing")).toHaveText("23");
  await expect(
    page.getByTestId("stock-card").locator('[data-row="movement"]'),
  ).toHaveCount(5);
});

async function importFile(rows: (string | number)[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("สต็อกตั้งต้น");
  sheet.addRow([
    "รหัสสินค้า (sku)",
    "จำนวน (qty)",
    "หน่วย (uom)",
    "เลขล็อต (lot_no)",
    "BBD (expiry_date)",
    "ตำแหน่ง (location_code)",
  ]);
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test("stock import shows the bad row number, then commits after the file is fixed", async ({
  page,
}) => {
  const mime =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  await page.goto("/stock/import");
  await page
    .getByRole("combobox", { name: "เจ้าของสินค้า" })
    .selectOption(fx.customerA.id);
  await page.locator("#si-warehouse").selectOption(fx.warehouse.id);
  await page.getByLabel("เลขที่ Invoice เจ้าของสินค้า").fill(`IMP-${tag}`);

  const bad = await importFile([
    [fx.p1.sku, 5, "", "", "", "S2"],
    [fx.p2.sku, 3, "", "IMP-1", "2027-05-31", "S2"],
    ["NO-SUCH-SKU", 1, "", "", "", ""],
  ]);
  await page
    .locator("#si-file")
    .setInputFiles({ name: "stock.xlsx", mimeType: mime, buffer: bad });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  const preview = page.getByTestId("import-preview");
  await expect(preview).toBeVisible();
  const errorRow = preview.locator('[data-row-status="error"]');
  await expect(errorRow).toHaveCount(1);
  await expect(errorRow).toContainText("4");
  await expect(errorRow).toContainText("ไม่พบสินค้านี้");
  await expect(page.getByTestId("import-commit")).toBeDisabled();

  const fixed = await importFile([
    [fx.p1.sku, 5, "", "", "", "S2"],
    [fx.p2.sku, 3, "", "IMP-1", "2027-05-31", "S2"],
    [fx.p1.sku, 2, "CS", "", "", "S1"],
  ]);
  await page
    .locator("#si-file")
    .setInputFiles({ name: "stock.xlsx", mimeType: mime, buffer: fixed });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(preview.locator('[data-row-status="error"]')).toHaveCount(0);
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-result")).toContainText(
    "นำเข้าสำเร็จ 3 แถว",
  );
  await expect(page.getByTestId("import-result")).toContainText("56 ชิ้น");
});

test.describe("customer access", () => {
  test.use({ storageState: storageStatePath("CUSTOMER_A") });

  test("a merchant cannot open the staff stock screens", async ({ page }) => {
    for (const path of [
      "/receiving",
      "/issues",
      "/stock",
      "/scan/move",
      "/stock/adjust",
      "/reports/client",
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/portal$/);
    }
    const exportResponse = await page.request.get("/api/stock/export");
    expect(exportResponse.status()).toBe(403);
    const templateResponse = await page.request.get(
      "/api/stock/template?kind=import",
    );
    expect(templateResponse.status()).toBe(403);
  });
});
