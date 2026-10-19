import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import ExcelJS from "exceljs";
import sharp from "sharp";
import { devices, expect, test, type Page } from "@playwright/test";
import { connectDb } from "../../scripts/lib/db";
import { storageStatePath } from "./auth-state";
import { bangkokDate, fillLogin } from "./helpers";
import {
  createPortalUser,
  openReceipt,
  signInSeed,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("STAFF") });
let fx: StockFixture;
let portal: PortalUser;
let issueId = "";
let issueNo = "";
let proofId = "";
let activity = "";
const r2Configured = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
].every((key) => Boolean(process.env[key]));
const NO_MONEY =
  /฿|unit_cost|unit_price|selling_price|standard_cost|value_thb|gross_profit|ต้นทุน|ราคาขาย|มูลค่า|ค่าบริการ/;

test.beforeAll(async ({}, testInfo) => {
  // Customer/warehouse codes have a 20-character limit, including fixture prefixes.
  const tag = `RG${testInfo.project.name === "mobile" ? "M" : "D"}-${Date.now().toString(36)}`;
  mkdirSync("docs/screenshots/report-gaps", { recursive: true });
  activity = `กิจกรรมทดสอบ ${tag}`;
  fx = await createStockFixture(tag);
  portal = await createPortalUser(fx, tag);
  const staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `E2E-GAPS-INV-${tag}`);
  const result = await staff.rpc("receive_stock", {
    p_receipt_id: receipt,
    p_product_id: fx.p2.id,
    p_location_id: fx.s1.id,
    p_qty: 12,
    p_note: "",
    p_uom: "EA",
    p_lot_no: `E2E-GAPS-LOT-${tag}`,
    p_expiry_date: bangkokDate(30),
    p_idempotency_key: randomUUID(),
  });
  if (result.error) throw Error("Report fixture receiving failed");
  const db = await connectDb();
  try {
    await db.query(
      "update public.inbound_receipts set received_date=$2 where id=$1",
      [receipt, bangkokDate(-4)],
    );
    await db.query(
      "update public.products set description='รายละเอียดสินค้าทดสอบ E2E' where id=$1",
      [fx.p2.id],
    );
  } finally {
    await db.end();
  }
});

test("1. staff ships a lot product with an activity", async ({ page }) => {
  await page.goto("/shipments/new");
  await page.getByLabel("เจ้าของสินค้า").selectOption(fx.customerA.id);
  await page.getByLabel("คลังที่ส่งออก").selectOption(fx.warehouse.id);
  await page.getByLabel("ชื่อผู้รับ").fill("ผู้รับทดสอบ 1");
  await page.getByLabel("เบอร์โทร", { exact: true }).fill("0800000001");
  await page.getByLabel("ที่อยู่จัดส่ง").fill("1 ถนนทดสอบ กรุงเทพฯ");
  await page.getByLabel("รหัสไปรษณีย์", { exact: true }).fill("10110");
  await page.getByLabel("กิจกรรม / แคมเปญ", { exact: true }).fill(activity);
  await page.getByTestId("shipment-search").fill(fx.p2.sku);
  await page.getByTestId("shipment-search").press("Enter");
  await expect(page.getByTestId("shipment-line")).toHaveCount(1);
  await page.getByLabel(`จำนวน ${fx.p2.sku}`).fill("3");
  await page.getByTestId("shipment-submit").click();
  await expect(page).toHaveURL(/\/shipments\/[0-9a-f-]{36}$/);
  issueId = page.url().split("/").at(-1)!;
  issueNo = await page.getByTestId("shipment-no").innerText();
  await expect(page.locator("#edit-shipment-activity")).toHaveValue(activity);
});

async function expectProofImage(page: Page) {
  const image = page.getByTestId("shipment-proof").getByRole("img");
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}

test("2. staff attaches a photo proof", async ({ page }, testInfo) => {
  test.skip(
    !r2Configured,
    "R2 is not configured; only the proof upload step is skipped",
  );
  await page.goto(`/shipments/${issueId}`);
  const invalid = await page.request.post(`/api/shipments/${issueId}/proofs`, {
    multipart: {
      idempotencyKey: randomUUID(),
      file: {
        name: "invalid.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("not a PDF"),
      },
    },
  });
  expect(invalid.status()).toBe(422);
  const image = await sharp({
    create: {
      width: 400,
      height: 300,
      channels: 3,
      background: { r: 235, g: 235, b: 235 },
    },
  })
    .jpeg()
    .toBuffer();
  // Observe the real form key before browser debugging APIs omit multipart file data.
  // Requests still use the original fetch implementation and the live server/R2.
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (
        typeof input === "string" &&
        input.startsWith("/api/shipments/") &&
        input.endsWith("/proofs") &&
        init?.body instanceof FormData
      ) {
        sessionStorage.setItem(
          "e2e-proof-key",
          String(init.body.get("idempotencyKey") ?? ""),
        );
      }
      return send(input, init);
    };
  });
  const uploaded = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/shipments/${issueId}/proofs`) &&
      response.request().method() === "POST",
  );
  await page.getByTestId("proof-file-input").setInputFiles({
    name: "invented-test-proof.jpg",
    mimeType: "image/jpeg",
    buffer: image,
  });
  await expect(page.getByTestId("shipment-proof")).toHaveCount(1, {
    timeout: 60000,
  });
  await expectProofImage(page);
  const href = await page.getByTestId("proof-open").getAttribute("href");
  proofId = href!.split("/").at(-1)!;
  expect((await uploaded).status()).toBe(200);
  const retryKey = await page.evaluate(() =>
    sessionStorage.getItem("e2e-proof-key"),
  );
  expect(retryKey).toBeTruthy();
  // Chromium omits file bytes from captured multipart request bodies. Download the exact
  // saved compressed file and rebuild multipart with the original key to test a real retry.
  const savedFile = await page.request.get(href!);
  expect(savedFile.status()).toBe(200);
  const replay = await page.request.post(`/api/shipments/${issueId}/proofs`, {
    multipart: {
      idempotencyKey: retryKey!,
      note: "",
      file: {
        name: "proof.webp",
        mimeType: savedFile.headers()["content-type"]!,
        buffer: await savedFile.body(),
      },
    },
  });
  expect(replay.status()).toBe(200);
  expect(((await replay.json()) as { proofId: string }).proofId).toBe(proofId);
  const response = await page.request.get(href!, { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers()["cache-control"]).toContain("no-store");
  await page.screenshot({
    path: `docs/screenshots/report-gaps/proofs-${testInfo.project.name}.png`,
    fullPage: true,
  });
});

async function workbookText(bytes: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  const values: string[] = [];
  book.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => values.push(String(cell.value ?? ""))),
    ),
  );
  return values.join(" | ");
}

test("3. staff combined report shows lot, BBD, activity and exports Excel", async ({
  page,
}, testInfo) => {
  const query = new URLSearchParams({
    from: bangkokDate(-7),
    to: bangkokDate(),
    customer: fx.customerA.id,
    q: activity,
  });
  await page.goto(`/reports/shipment-lines?${query}`);
  const report = page.getByTestId("shipment-lines-report");
  await expect(report.getByText(activity, { exact: true })).toBeVisible();
  await expect(
    report.getByText(/E2E-GAPS-LOT-/, { exact: false }),
  ).toBeVisible();
  const [year, month, day] = bangkokDate(30).split("-");
  await expect(
    report.getByText(`${day}/${month}/${year}`, { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText("รายละเอียดสินค้าทดสอบ E2E", { exact: true }),
  ).toBeVisible();
  const exportResponse = await page.request.get(
    `/api/reports/shipment-lines?${query}`,
  );
  expect(exportResponse.status()).toBe(200);
  const text = await workbookText(await exportResponse.body());
  expect(text).toContain(activity);
  expect(text).toContain("วันหมดอายุ");
  expect(text).toContain("วันที่รับเข้า");
  expect(text).not.toMatch(NO_MONEY);
  await page.screenshot({
    path: `docs/screenshots/report-gaps/staff-report-${testInfo.project.name}.png`,
    fullPage: true,
  });
});

test("4. the owner sees the report and proofs with no money", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    ...devices[
      testInfo.project.name === "mobile" ? "Pixel 7" : "Desktop Chrome"
    ],
    baseURL: "http://localhost:3000",
  });
  const page = await context.newPage();
  try {
    await fillLogin(page, portal.email, portal.password);
    await expect(page).toHaveURL(/\/portal$/);
    await page.getByTestId("portal-tab-shipment-lines").click();
    const report = page.getByTestId("shipment-lines-report");
    await expect(report).toBeVisible();
    await page.waitForLoadState("networkidle");
    await report
      .getByRole("textbox", { name: "ค้นหา", exact: true })
      .fill(activity);
    await report.getByRole("button", { name: "แสดงรายงาน" }).click();
    await page.waitForURL((url) => url.searchParams.get("q") === activity);
    await expect(
      page.getByRole("textbox", { name: "ค้นหา", exact: true }),
    ).toHaveValue(activity);
    await expect(
      page
        .getByTestId("shipment-lines-report")
        .getByText(activity, { exact: true }),
    ).toBeVisible();
    expect(await page.content()).not.toMatch(NO_MONEY);
    const query = new URLSearchParams({
      from: bangkokDate(-7),
      to: bangkokDate(),
      q: activity,
    });
    const result = await page.request.get(
      `/api/portal/shipment-lines?${query}`,
    );
    expect(result.status()).toBe(200);
    const text = await workbookText(await result.body());
    expect(text).toContain(activity);
    expect(text).not.toContain("รหัสเจ้าของสินค้า");
    expect(text).not.toMatch(NO_MONEY);
    await page.screenshot({
      path: `docs/screenshots/report-gaps/portal-report-${testInfo.project.name}.png`,
      fullPage: true,
    });
    await page.goto(`/portal?tab=shipments&q=${encodeURIComponent(activity)}`);
    await expect(page.getByTestId("portal-shipments-table")).toContainText(
      activity,
    );
    await expect(page.getByTestId("portal-shipments-table")).toContainText(
      issueNo,
    );
    if (r2Configured) {
      await page
        .getByRole("link", { name: "หลักฐาน (1)", exact: true })
        .click();
      await expect(page.getByTestId("shipment-proof")).toHaveCount(1);
      await expectProofImage(page);
      const href = await page.getByTestId("proof-open").getAttribute("href");
      expect(
        (await page.request.get(href!, { maxRedirects: 0 })).status(),
      ).toBe(307);
      expect(await page.content()).not.toMatch(NO_MONEY);
      await page.screenshot({
        path: `docs/screenshots/report-gaps/portal-proofs-${testInfo.project.name}.png`,
        fullPage: true,
      });
    }
  } finally {
    await context.close();
  }
});

test("5. proofs reject anonymous and another customer; staff can remove with confirmation", async ({
  browser,
  page,
}) => {
  const url = `/api/shipments/${issueId}/proofs/${proofId || randomUUID()}`;
  const anonymous = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const other = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_B"),
  });
  try {
    expect(
      (
        await anonymous.request.get(`http://localhost:3000${url}`, {
          maxRedirects: 0,
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await other.request.get(`http://localhost:3000${url}`, {
          maxRedirects: 0,
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await other.request.post(
          `http://localhost:3000/api/shipments/${issueId}/proofs`,
        )
      ).status(),
    ).toBe(403);
    if (!r2Configured) return;
    await page.goto(`/shipments/${issueId}`);
    await page.getByRole("button", { name: "ลบหลักฐาน", exact: true }).click();
    await expect(
      page.getByText("ยืนยันลบหลักฐานนี้?", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "ยืนยันลบหลักฐาน", exact: true })
      .click();
    await expect(page.getByTestId("shipment-proof")).toHaveCount(0);
  } finally {
    await anonymous.close();
    await other.close();
  }
});

test.afterAll(async () => {
  // Keep the private test object out of R2 even when a preceding browser assertion failed.
  if (!issueId) return;
  const db = await connectDb();
  try {
    const rows = await db.query<{ id: string; file_key: string }>(
      "select id,file_key from public.shipment_proofs where issue_id=$1",
      [issueId],
    );
    for (const row of rows.rows) {
      const { S3Client, DeleteObjectCommand } =
        await import("@aws-sdk/client-s3");
      const client = new S3Client({
        region: "auto",
        endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: process.env.R2_ACCESS_KEY_ID!,
          secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
        },
      });
      await client.send(
        new DeleteObjectCommand({
          Bucket: process.env.R2_BUCKET!,
          Key: row.file_key,
        }),
      );
      await db.query(
        "delete from public.shipment_proofs where id=$1 and issue_id=$2",
        [row.id, issueId],
      );
    }
  } finally {
    await db.end();
  }
});
