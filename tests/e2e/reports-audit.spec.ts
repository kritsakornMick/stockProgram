import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { rpc } from "../../src/lib/supabase/rpc";
import { storageStatePath } from "./auth-state";
import {
  openReceipt,
  receiveEa,
  signInSeed,
  type Api,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Phase 5 reports: aging, expiring (with their Excel exports) and the audit viewer. The fixture
// is named E2E-... and removed by the global teardown.

test.describe.configure({ mode: "serial" });

let fx: StockFixture;
let staff: Api;

function dayOffset(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" }).format(
    date,
  );
}

test.beforeAll(async ({}, testInfo) => {
  const tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  staff = await signInSeed("STAFF");
  const receipt = await openReceipt(staff, fx, `INV-E2E-RPT-${tag}`);
  await receiveEa(staff, receipt, fx.p1.id, fx.s1.id, 12);
  for (const [lot, expiry, qty] of [
    ["LOT-SOON", dayOffset(10), 6],
    ["LOT-OLD", dayOffset(-2), 4],
    ["LOT-FAR", dayOffset(200), 3],
  ] as const) {
    const { error } = await rpc(staff, "receive_stock", {
      p_receipt_id: receipt,
      p_product_id: fx.p2.id,
      p_location_id: fx.s2.id,
      p_qty: qty,
      p_uom: null,
      p_lot_no: lot,
      p_expiry_date: expiry,
      p_note: null,
      p_idempotency_key: randomUUID(),
    });
    if (error) throw new Error(`receive lot failed: ${error.message}`);
  }
});

test.describe("staff reports", () => {
  test.use({ storageState: storageStatePath("STAFF") });

  test("aging: the buckets, the row and the Excel export", async ({ page }) => {
    await page.goto(`/reports/aging?warehouse=${fx.warehouse.id}`);
    // everything was received today: all of it is in the first bucket
    await expect(page.getByTestId("aging-bucket-0-30")).toContainText("25");
    await expect(page.getByTestId("aging-bucket-90+")).toContainText("0 ชิ้น");
    await expect(page.getByTestId(`aging-days-${fx.p1.sku}`)).toHaveText("0");

    const response = await page.request.get(
      `/api/reports/aging?warehouse=${fx.warehouse.id}`,
    );
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("spreadsheetml");
    expect((await response.body()).length).toBeGreaterThan(1000);
  });

  test("expiring: lots in the window, expired ones flagged, far ones left out", async ({
    page,
  }) => {
    await page.goto(
      `/reports/expiring?warehouse=${fx.warehouse.id}&customer=${fx.customerA.id}&days=30`,
    );
    await expect(page.getByTestId("expiring-summary")).toContainText("2");
    await expect(
      page.getByTestId(`expiring-days-${fx.p2.sku}-LOT-SOON`),
    ).toHaveText("10");
    await expect(
      page.getByTestId(`expiring-days-${fx.p2.sku}-LOT-OLD`),
    ).toHaveText("-2");
    await expect(page.locator("body")).not.toContainText("LOT-FAR");
    await expect(page.getByText("หมดอายุแล้ว").first()).toBeVisible();

    const response = await page.request.get(
      `/api/reports/expiring?warehouse=${fx.warehouse.id}&days=30`,
    );
    expect(response.status()).toBe(200);
    const bad = await page.request.get("/api/reports/expiring?days=abc");
    expect(bad.status()).toBe(400);
  });

  test("the admin-only pages are closed to staff", async ({ page }) => {
    await page.goto("/admin/audit");
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goto("/reports/count-variance");
    await expect(page).toHaveURL(/\/dashboard/);
    const exportDenied = await page.request.get(
      "/api/reports/count-accuracy?from=2026-10-01&to=2026-10-31",
    );
    expect(exportDenied.status()).toBe(403);
  });
});

test.describe("admin audit viewer", () => {
  test.use({ storageState: storageStatePath("ADMIN") });

  test("exports are listed with the report name and the changes show their keys", async ({
    page,
  }) => {
    // the aging export of the previous test wrote an EXPORT row
    await page.goto("/admin/audit?action=EXPORT&table=report&record=aging");
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
    await page.getByTestId("audit-row").first().locator("summary").click();
    await expect(page.getByTestId("audit-diff").first()).toContainText(
      "warehouse_id",
    );

    // a count: the status change is highlighted
    const created = await rpc(staff, "create_stock_count", {
      p_warehouse_id: fx.warehouse.id,
      p_scope: { type: "locations", location_ids: [fx.s1.id] } as never,
      p_blind: true,
      p_note: "audit viewer",
      p_idempotency_key: randomUUID(),
    });
    expect(created.error).toBeNull();
    const countId = (created.data as { id: string }).id;
    await rpc(staff, "submit_count_line", {
      p_count_id: countId,
      p_product_id: fx.p1.id,
      p_location_id: fx.s1.id,
      p_lot_id: null,
      p_counted_qty: 12,
      p_idempotency_key: randomUUID(),
    });
    const submitted = await rpc(staff, "submit_stock_count", {
      p_count_id: countId,
      p_idempotency_key: randomUUID(),
      p_confirm_uncounted_zero: false,
    });
    expect(submitted.error).toBeNull();

    await page.goto(`/admin/audit?table=stock_counts&record=${countId}`);
    await expect(page.getByTestId("audit-row")).toHaveCount(2);
    const update = page.locator(
      '[data-testid="audit-row"][data-action="UPDATE"]',
    );
    await update.locator("summary").click();
    const changed = update.locator('tr[data-changed="true"]');
    await expect(changed.filter({ hasText: "status" })).toBeVisible();
    await expect(changed.filter({ hasText: "submitted_at" })).toBeVisible();

    // filters: a wrong record id finds nothing
    await page.goto("/admin/audit?table=stock_counts&record=nothing-here");
    await expect(
      page.getByText("ไม่พบประวัติตามเงื่อนไขที่เลือก"),
    ).toBeVisible();

    // keyset pagination: the unfiltered log has more than one page
    await page.goto("/admin/audit");
    await expect(page.getByTestId("audit-row")).toHaveCount(50);
    await page.getByTestId("audit-next").click();
    await expect(page).toHaveURL(/after=\d+/);
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
  });
});
