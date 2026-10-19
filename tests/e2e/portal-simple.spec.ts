import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

import { storageStatePath } from "./auth-state";
import { bangkokDate } from "./helpers";

test.use({ storageState: storageStatePath("CUSTOMER_BRAND") });

// Owner decision 2026-10-14: a brand owner never sees money. The raw server response (which also
// carries the data the page hydrates from) and the rendered page must hold no baht sign and no
// money field.
const MONEY_IN_HTML =
  /฿|stock_value|sales_month|gross_profit|value_thb|unit_cost|unit_price|selling_price|standard_cost/;

async function expectNoMoney(page: Page, path: string) {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  expect(await response.text()).not.toMatch(MONEY_IN_HTML);
  await page.goto(path);
  await expect(page.getByTestId("portal-tab-orders")).toBeVisible();
  expect(await page.content()).not.toContain("฿");
}

// The brand-owner portal after the simplification (docs/phase-3b F7) and the no-money decision:
// four KPIs without money, then the stock by product with an expandable lot view.
test("the portal shows four KPIs without money and the stock by product with lots that open", async ({
  page,
}) => {
  await page.goto("/portal");
  for (const id of ["total", "skus", "issued", "attention"]) {
    await expect(page.getByTestId(`portal-kpi-${id}`)).toBeVisible();
  }
  for (const id of ["value", "sales", "near", "expired", "received", "open"]) {
    await expect(page.getByTestId(`portal-kpi-${id}`)).toHaveCount(0);
  }
  await expect(page.getByTestId("portal-kpi-issued")).toContainText(
    "รับเข้าสัปดาห์นี้",
  );

  const table = page.getByTestId("portal-stock-table");
  await expect(table).toBeVisible();
  // Every product row starts with a thumbnail: the photo, or the box icon when it has none.
  const productRows = table.locator("tbody > tr[data-expiry]");
  const rowCount = await productRows.count();
  expect(rowCount).toBeGreaterThan(0);
  await expect(table.getByTestId("product-thumb")).toHaveCount(rowCount);
  // The label changes between "ดู" and "ซ่อน", so the button is found by its state attribute.
  const opener = table.locator("button[aria-expanded]").first();
  await expect(opener).toBeVisible();
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  await expect(table.getByText("Lot No.", { exact: false })).toBeVisible();
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
});

test("the portal has no sales, value or service fee tab and no money column", async ({
  page,
}) => {
  await page.goto("/portal");
  // orders and returns are tabs only while the "orders" switch is on (the E2E run pins it on)
  for (const id of ["stock", "received", "shipments", "orders", "returns"]) {
    await expect(page.getByTestId(`portal-tab-${id}`)).toBeVisible();
  }
  for (const id of ["sales", "value", "invoices"]) {
    await expect(page.getByTestId(`portal-tab-${id}`)).toHaveCount(0);
  }
  await expect(page.getByText("ยอดขาย")).toHaveCount(0);
  await expect(page.getByText("ค่าบริการ")).toHaveCount(0);
  await expect(page.getByText("มูลค่า")).toHaveCount(0);

  // The old tabs fall back to the stock view, and the service fee pages are gone.
  for (const tab of ["sales", "value"]) {
    await page.goto(`/portal?tab=${tab}`);
    await expect(page.getByTestId("portal-stock")).toBeVisible();
    await expect(page.getByTestId(`portal-${tab}`)).toHaveCount(0);
  }
  await page.goto("/portal/invoices");
  await expect(page.getByTestId("not-found")).toBeVisible();
  await page.goto("/portal/invoices/00000000-0000-4000-8000-000000000000");
  await expect(page.getByTestId("not-found")).toBeVisible();
});

test("no portal page holds a baht sign or a money field", async ({ page }) => {
  for (const path of [
    "/portal",
    "/portal?tab=stock",
    "/portal?tab=received",
    "/portal?tab=shipments",
    "/portal/orders",
    "/portal/returns",
  ]) {
    await expectNoMoney(page, path);
  }
});

async function workbookText(page: Page, path: string): Promise<string> {
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("spreadsheetml");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await response.body()) as unknown as ArrayBuffer);
  const texts: string[] = [];
  workbook.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => texts.push(String(cell.value ?? ""))),
    ),
  );
  return texts.join(" | ");
}

test("the report tables and the Excel exports have no money column", async ({
  page,
}) => {
  await page.goto("/portal?tab=received");
  await expect(page.getByTestId("portal-received")).toBeVisible();
  await page.goto("/portal?tab=shipments");
  await expect(page.getByTestId("portal-shipments")).toBeVisible();
  await page.goto("/portal");
  const table = page.getByTestId("portal-stock-table");
  await expect(table.locator("thead")).not.toContainText(/Value|บาท|Unit cost/);

  const to = bangkokDate();
  const from = bangkokDate(-30);
  const stock = await workbookText(page, "/api/portal/stock");
  const received = await workbookText(
    page,
    `/api/portal/received?from=${from}&to=${to}`,
  );
  const shipments = await workbookText(
    page,
    `/api/portal/shipments?from=${from}&to=${to}`,
  );
  expect(stock).toContain("Material Code");
  expect(received).toContain("Material Code");
  expect(shipments).toContain("Shipment No.");
  for (const text of [stock, received, shipments]) {
    expect(text).not.toMatch(/Unit cost|Value|THB|฿|ต้นทุน|มูลค่า|บาท/);
  }
  // owner decision 2026-10-15: a customer sees the phone number of the recipient of its own shipments
  expect(shipments).toContain("Phone");
});
