import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { connectDb } from "../../scripts/lib/db";
import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";
import { createPortalUser } from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 5 billing: the company profile and VAT settings, the rate card with its example, an invoice
// for last month computed from a backdated ledger and two shipped orders, a manual charge, the
// finalization, the printable invoice, what the merchant sees in the portal (and what another
// merchant does not), and void then regenerate. Everything is named E2E-... and removed by the
// global teardown; the two settings the test changes are put back at the end.

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("ADMIN") });

let fx: StockFixture;
let tag = "";
let invoiceId = "";
let invoiceNo = "";
let originalVat: unknown;
let originalProfile: unknown;

// Last month in Bangkok: its number of days and a helper that builds a moment in it.
function lastMonth() {
  const bangkok = new Date(Date.now() + 7 * 3_600_000);
  let year = bangkok.getUTCFullYear();
  let month = bangkok.getUTCMonth(); // 0-based: this month
  if (month === 0) {
    year -= 1;
    month = 12;
  }
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return {
    key,
    days,
    at: (day: number, hour: number) =>
      `${key}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00+07:00`,
  };
}

function money(cents: number): string {
  return (cents / 100).toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// What the invoice must show, in satang (integers, so the test does no float money math):
// receive 100 x 2.00, issue 20 x 3.00, two orders x 10.00, (3 - 1) + (1 - 1) = 2 extra x 4.00 and
// storage (8 days of 100 + the rest of the month at 80) x 0.50.
function expected(days: number) {
  const unitDays = 8 * 100 + (days - 9) * 80;
  const subtotal = 20_000 + 6_000 + 2_000 + 800 + unitDays * 50;
  const vat = Math.round((subtotal * 7) / 100);
  return { unitDays, subtotal, vat, total: subtotal + vat };
}

async function seedLedgerAndOrders(): Promise<void> {
  const month = lastMonth();
  const db = await connectDb();
  try {
    const actor = randomUUID();
    await db.query("begin");
    await db.query(
      "insert into public.stock_levels (product_id, location_id, on_hand) values ($1, $2, 80)",
      [fx.p1.id, fx.s1.id],
    );
    await db.query(
      `insert into public.stock_movements (product_id, location_id, movement_type, qty_change, balance_after, actor_id, created_at)
       values ($1, $2, 'receive', 100, 100, $3, $4), ($1, $2, 'issue', -20, 80, $3, $5)`,
      [fx.p1.id, fx.s1.id, actor, month.at(2, 9), month.at(10, 11)],
    );
    for (const [index, units] of [3, 1].entries()) {
      const order = await db.query<{ id: string }>(
        `insert into public.orders (
           customer_id, warehouse_id, order_no, recipient_name, recipient_address, status,
           carrier, carrier_tracking_no, sla_due_at, created_at, packed_at, shipped_at, created_by
         ) values ($1, $2, $3, 'ผู้รับทดสอบ (E2E)', 'ที่อยู่ทดสอบ', 'shipped', 'FLASH', $4,
                   $5::timestamptz + interval '20 hours', $5, $5, $5::timestamptz + interval '1 hour', $6)
         returning id`,
        [
          fx.customerA.id,
          fx.warehouse.id,
          `E2E-BILL-${tag}-${index}`,
          `TH${tag}${index}`.slice(0, 20),
          month.at(12, 8),
          actor,
        ],
      );
      await db.query(
        "insert into public.order_items (order_id, product_id, qty, picked_qty) values ($1, $2, $3, $3)",
        [order.rows[0]?.id, fx.p1.id, units],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  await seedLedgerAndOrders();
  const { data } = await adminApi()
    .from("app_settings")
    .select("key, value")
    .in("key", ["vat_rate", "company_profile"]);
  const byKey = new Map((data ?? []).map((row) => [row.key, row.value]));
  originalVat = byKey.get("vat_rate");
  originalProfile = byKey.get("company_profile");
});

test.afterAll(async () => {
  // the settings the first test changes are put back
  const api = adminApi();
  if (originalVat !== undefined) {
    await api
      .from("app_settings")
      .update({ value: originalVat as never })
      .eq("key", "vat_rate");
  }
  if (originalProfile !== undefined) {
    await api
      .from("app_settings")
      .update({ value: originalProfile as never })
      .eq("key", "company_profile");
  }
});

async function openDraftFromList(page: Page) {
  await page.goto("/admin/billing");
  await page.getByTestId(`generate-${fx.customerA.code}`).click();
  await expect(page).toHaveURL(/\/admin\/billing\/invoices\/[0-9a-f-]{36}$/, {
    timeout: 60_000,
  });
  return page.url().split("/").pop() as string;
}

test("1. the VAT rate and the company profile are set on the settings page", async ({
  page,
}) => {
  await page.goto("/admin/settings");
  if ((originalProfile as { sample?: boolean } | undefined)?.sample === true) {
    await expect(page.getByTestId("profile-sample-note")).toBeVisible();
  }
  await page.getByTestId("vat-rate").fill("7");
  await page.getByTestId("vat-save").click();
  await expect(
    page.getByText("บันทึกอัตราภาษีมูลค่าเพิ่มเรียบร้อย").first(),
  ).toBeVisible();

  await page.getByTestId("company-name").fill("บริษัท ทดสอบ เอ็กซ์เพรส จำกัด");
  await page.getByTestId("company-address").fill("99 ถนนทดสอบ กรุงเทพฯ 10110");
  await page.getByTestId("company-save").click();
  await expect(
    page.getByText("บันทึกข้อมูลบริษัทเรียบร้อย").first(),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("profile-sample-note")).toHaveCount(0);

  // a bad VAT value is refused with a message
  await page.getByTestId("vat-rate").fill("107");
  await page.getByTestId("vat-save").click();
  await expect(page.getByText("ใส่ตัวเลข 0 ถึง 100")).toBeVisible();
  await page.getByTestId("vat-rate").fill("7");
});

test("2. the placeholder rates are replaced by the real rate card, with an example", async ({
  page,
}) => {
  await page.goto(`/admin/billing/rates?customer=${fx.customerA.id}`);
  await expect(page.getByTestId("rates-sample-note")).toBeVisible();
  await expect(
    page.locator('[data-testid="rate-card-row"][data-sample="true"]'),
  ).toHaveCount(1);

  const rates: Record<string, string> = {
    storage_unit_day: "0.50",
    receive_unit: "2",
    issue_unit: "3",
    order_pick_pack: "10",
    order_extra_item: "4",
    return_unit: "5",
    monthly_minimum: "100",
  };
  for (const [activity, price] of Object.entries(rates)) {
    await page.getByTestId(`rate-${activity}`).fill(price);
  }
  // 3,000 unit-days x 0.50 + 500 x 2 + 200 x 3 + 40 x 10 + 25 x 4 + 3 x 5 = 3,615.00
  await expect(page.getByTestId("rate-preview-total")).toContainText(
    "3,615.00",
  );

  // a bad price is refused before anything is saved
  await page.getByTestId("rate-receive_unit").fill("abc");
  await page.getByTestId("rate-save").click();
  await expect(page.getByText("ราคาต้องเป็นตัวเลข").first()).toBeVisible();
  await page.getByTestId("rate-receive_unit").fill("2");

  await page.getByTestId("rate-save").click();
  await expect(
    page.getByText("บันทึกอัตราค่าบริการเรียบร้อย").first(),
  ).toBeVisible();
  await expect(page.getByTestId("rates-sample-note")).toHaveCount(0);
  await expect(
    page.locator('[data-testid="rate-card-row"][data-sample="true"]'),
  ).toHaveCount(0);
});

test("3. a draft for last month is computed from the ledger and the orders; a manual charge", async ({
  page,
}) => {
  const month = lastMonth();
  const want = expected(month.days);
  invoiceId = await openDraftFromList(page);

  await expect(page.getByTestId("invoice-subtotal")).toHaveText(
    money(want.subtotal),
  );
  await expect(page.getByTestId("invoice-vat")).toHaveText(money(want.vat));
  await expect(page.getByTestId("invoice-total")).toHaveText(money(want.total));
  await expect(page.getByTestId("invoice-line")).toHaveCount(5);
  await expect(page.getByTestId("invoice-no")).toContainText("ยังไม่มี");
  await expect(page.getByTestId("invoice-baht-text")).toContainText("บาท");

  // the drill-down of the storage line lists every day with stock
  const storage = page.locator('[data-line-type="storage"]');
  await storage.locator("summary").click();
  await expect(storage.locator("tbody tr")).toHaveCount(month.days - 1);

  // a manual charge: 2 x 5.50 = 11.00
  await page.getByTestId("adj-description").fill("ค่าฉลากติดกล่อง");
  await page.getByTestId("adj-quantity").fill("2");
  await page.getByTestId("adj-price").fill("5.5");
  await page.getByTestId("adj-reason").fill("ลูกค้าขอติดฉลากพิเศษ");
  await page.getByTestId("adj-add").click();
  await expect(page.getByTestId("invoice-line")).toHaveCount(6);
  await expect(page.getByTestId("invoice-subtotal")).toHaveText(
    money(want.subtotal + 1_100),
  );
  await page.getByRole("button", { name: "ลบ", exact: true }).click();
  await expect(page.getByTestId("invoice-line")).toHaveCount(5);
  await expect(page.getByTestId("invoice-subtotal")).toHaveText(
    money(want.subtotal),
  );

  // recomputing keeps the same invoice and the same figures
  await page.getByTestId("invoice-regenerate").click();
  await expect(page.getByTestId("invoice-total")).toHaveText(money(want.total));
  expect(page.url()).toContain(invoiceId);
});

test("4. the invoice is finalized, gets its number and prints as a service statement", async ({
  page,
}) => {
  const want = expected(lastMonth().days);
  await page.goto(`/admin/billing/invoices/${invoiceId}`);
  await page.getByTestId("invoice-finalize").click();
  await page.getByTestId("finalize-confirm").click();
  await expect(page.getByTestId("invoice-no")).toContainText(
    /INV-\d{6}-\d{4}/,
    { timeout: 30_000 },
  );
  invoiceNo = (await page.getByTestId("invoice-no").innerText()).trim();
  // a finalized invoice has no finalize button and no manual-charge panel
  await expect(page.getByTestId("invoice-finalize")).toHaveCount(0);
  await expect(page.getByTestId("adjustment-panel")).toHaveCount(0);
  await expect(page.getByTestId("invoice-void")).toBeVisible();

  await page.goto(`/admin/billing/invoices/${invoiceId}/print`);
  await expect(page.getByTestId("document-no")).toHaveText(invoiceNo);
  await expect(page.locator("h1")).toContainText("ใบแจ้งค่าบริการ");
  await expect(page.getByTestId("print-not-tax-invoice")).toHaveText(
    "เอกสารนี้ไม่ใช่ใบกำกับภาษี",
  );
  await expect(page.getByTestId("invoice-seller")).toContainText(
    "บริษัท ทดสอบ เอ็กซ์เพรส จำกัด",
  );
  await expect(page.getByTestId("invoice-buyer")).toContainText(
    fx.customerA.code,
  );
  await expect(page.getByTestId("print-total")).toHaveText(money(want.total));
  await expect(page.getByTestId("print-vat")).toHaveText(money(want.vat));
  await expect(page.getByTestId("print-baht-text")).toContainText("บาท");
  await expect(page.getByTestId("print-lines")).toContainText("ค่าฝากสินค้า");
});

test("5. the merchant sees the finalized invoice and nobody else does", async ({
  browser,
}) => {
  const want = expected(lastMonth().days);
  const user = await createPortalUser(fx, `bill${tag}`);
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await fillLogin(page, user.email, user.password);
  await expect(page).toHaveURL(/\/portal$/, { timeout: 60_000 });

  await page.goto("/portal/invoices");
  await expect(page.getByRole("link", { name: invoiceNo })).toBeVisible();
  await page.getByRole("link", { name: invoiceNo }).click();
  await expect(page).toHaveURL(new RegExp(`/portal/invoices/${invoiceId}$`));
  await expect(page.getByTestId("invoice-total")).toHaveText(money(want.total));
  await expect(page.getByTestId("invoice-line")).toHaveCount(5);
  await expect(page.getByText("เอกสารนี้ไม่ใช่ใบกำกับภาษี")).toBeVisible();
  const storage = page.locator('[data-line-type="storage"]');
  await storage.locator("summary").click();
  await expect(storage.locator("tbody tr").first()).toBeVisible();
  // the merchant's view has no manual-charge panel and no admin actions
  await expect(page.getByTestId("adjustment-panel")).toHaveCount(0);
  await expect(page.getByTestId("invoice-finalize")).toHaveCount(0);

  await page.goto(`/portal/invoices/${invoiceId}/print`);
  await expect(page.getByTestId("document-no")).toHaveText(invoiceNo);
  await expect(page.getByTestId("print-total")).toHaveText(money(want.total));
  await context.close();

  // another merchant gets the 404 page, for the page and for the print view
  const other = await browser.newContext({
    storageState: storageStatePath("CUSTOMER_B"),
  });
  const otherPage = await other.newPage();
  await otherPage.goto(`/portal/invoices/${invoiceId}`);
  await expect(otherPage.getByTestId("not-found")).toBeVisible();
  await otherPage.goto(`/portal/invoices/${invoiceId}/print`);
  await expect(otherPage.getByTestId("not-found")).toBeVisible();
  await otherPage.goto("/portal/invoices");
  await expect(otherPage.getByRole("link", { name: invoiceNo })).toHaveCount(0);
  // and a merchant cannot open the admin pages
  await otherPage.goto(`/admin/billing/invoices/${invoiceId}`);
  await expect(otherPage).toHaveURL(/\/portal/);
  await other.close();
});

test("6. voiding takes the invoice away from the merchant; a new draft can be made", async ({
  page,
  browser,
}) => {
  await page.goto(`/admin/billing/invoices/${invoiceId}`);
  await page.getByTestId("invoice-void").click();
  await page.getByTestId("void-reason").fill("ออกผิดเดือน ต้องออกใหม่");
  await page.getByTestId("void-confirm").click();
  await expect(page.getByText("ยกเลิกใบแจ้ง").first()).toBeVisible({
    timeout: 30_000,
  });

  const user = await createPortalUser(fx, `void${tag}`);
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const portal = await context.newPage();
  await fillLogin(portal, user.email, user.password);
  await expect(portal).toHaveURL(/\/portal$/, { timeout: 60_000 });
  await portal.goto("/portal/invoices");
  await expect(portal.getByRole("link", { name: invoiceNo })).toHaveCount(0);
  await portal.goto(`/portal/invoices/${invoiceId}`);
  await expect(portal.getByTestId("not-found")).toBeVisible();
  await context.close();

  // the month can be computed again: a new invoice, not the void one
  const newId = await openDraftFromList(page);
  expect(newId).not.toBe(invoiceId);
  await expect(page.getByTestId("invoice-total")).toHaveText(
    money(expected(lastMonth().days).total),
  );
});

test("7. staff cannot open the billing pages", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await context.newPage();
  await page.goto("/admin/billing");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto(`/admin/billing/invoices/${invoiceId}/print`);
  await expect(page).toHaveURL(/\/dashboard/);
  await context.close();
});
