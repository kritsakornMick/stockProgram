import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

import { storageStatePath } from "./auth-state";

test.use({ storageState: storageStatePath("STAFF") });

type Row = (string | number)[];

const HEADERS = [
  "รหัสสินค้า (sku)",
  "ชื่อสินค้า (name)",
  "หน่วยนับ (unit)",
  "ติดตามล็อต (track_lots)",
  "หน่วยบรรจุ (case_uom)",
  "ชื่อหน่วยบรรจุ (case_label)",
  "จำนวนต่อหน่วยบรรจุ (case_qty)",
];

async function workbook(rows: Row[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("สินค้า");
  sheet.addRow(HEADERS);
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("a file with one bad row shows the error, a fixed file imports, and a repeat reports existing SKUs", async ({
  page,
}, testInfo) => {
  const prefix = `E2E-I${testInfo.project.name.slice(0, 1).toUpperCase()}${Date.now()}`;
  const good1: Row = [
    `${prefix}-1`,
    "สินค้านำเข้า 1",
    "EA",
    "ใช่",
    "CS",
    "ลัง",
    24,
  ];
  const good2: Row = [`${prefix}-2`, "สินค้านำเข้า 2", "EA", "ไม่", "", "", ""];
  const bad: Row = [`${prefix}-3`, "", "EA", "ใช่", "CS", "", ""];

  await page.goto("/products/import");
  await page.waitForLoadState("networkidle");
  const options = await page
    .locator("#import-customer option")
    .allTextContents();
  await page.locator("#import-customer").selectOption({
    label: options.find((text) => text.startsWith("SHOP-B")) as string,
  });

  // First file: row 4 has no name and an incomplete pack size.
  await page.locator("#import-file").setInputFiles({
    name: "products.xlsx",
    mimeType: XLSX,
    buffer: await workbook([good1, good2, bad]),
  });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("ผิดพลาด 1");
  const errorRow = page.getByTestId("import-error-row");
  await expect(errorRow).toHaveCount(1);
  await expect(errorRow).toContainText("ชื่อสินค้า: กรุณากรอก");
  await expect(errorRow).toContainText("ให้ครบทั้ง 3 ช่อง");
  await expect(errorRow.locator("td").first()).toHaveText("4");
  // The import button stays disabled while any row has an error.
  await expect(
    page.getByRole("button", { name: "นำเข้า", exact: true }),
  ).toBeDisabled();

  // Fixed file: all rows are fine.
  const fixed: Row = [
    `${prefix}-3`,
    "สินค้านำเข้า 3",
    "EA",
    "ใช่",
    "CS",
    "ลัง",
    12,
  ];
  await page.locator("#import-file").setInputFiles({
    name: "products-fixed.xlsx",
    mimeType: XLSX,
    buffer: await workbook([good1, good2, fixed]),
  });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("ผิดพลาด 0");
  await expect(page.getByTestId("import-summary")).toContainText("เพิ่มใหม่ 3");
  await page.getByRole("button", { name: "นำเข้า", exact: true }).click();
  await expect(page.getByTestId("import-result")).toContainText("เพิ่มใหม่ 3");

  // The products exist, with their pack sizes.
  await page.goto(`/products?q=${prefix}`);
  await expect(page.getByText(`${prefix}-1`).first()).toBeVisible();
  await page
    .getByText(`${prefix}-1`)
    .first()
    .locator("xpath=ancestor::tr")
    .getByRole("link", { name: "เปิด" })
    .click();
  await expect(page.getByTestId("pack-size")).toContainText("= 24 EA");

  // Importing the same file again is blocked in the preview (SKUs exist) unless updating.
  await page.goto("/products/import");
  await page.waitForLoadState("networkidle");
  await page.locator("#import-customer").selectOption({
    label: options.find((text) => text.startsWith("SHOP-B")) as string,
  });
  await page.locator("#import-file").setInputFiles({
    name: "products-fixed.xlsx",
    mimeType: XLSX,
    buffer: await workbook([good1, good2, fixed]),
  });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("ผิดพลาด 3");
  await expect(page.getByTestId("import-error-row").first()).toContainText(
    "มีอยู่แล้ว",
  );

  await page.getByLabel("อัปเดตสินค้าเดิม").check();
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByTestId("import-summary")).toContainText("อัปเดต 3");
  await page.getByRole("button", { name: "นำเข้า", exact: true }).click();
  await expect(page.getByTestId("import-result")).toContainText("อัปเดต 3");
});

test("the template downloads and a wrong file type is refused", async ({
  page,
}) => {
  await page.goto("/products/import");
  await page.waitForLoadState("networkidle");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "ดาวน์โหลดไฟล์ตัวอย่าง" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("product-import-template.xlsx");

  const options = await page
    .locator("#import-customer option")
    .allTextContents();
  await page.locator("#import-customer").selectOption({
    label: options.find((text) => text.startsWith("SHOP-A")) as string,
  });
  await page.locator("#import-file").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByRole("button", { name: "ตรวจไฟล์" }).click();
  await expect(page.getByText("รองรับเฉพาะไฟล์ .xlsx หรือ .csv")).toBeVisible();
});
