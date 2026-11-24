import { mkdirSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  computeStockStatus,
  countLowWithStock,
  mapMovementDays,
} from "../../src/features/dashboard/simple-chart-data";
import { storageStatePath } from "./auth-state";
import { signInSeed } from "./realtime-helpers";

test.use({ storageState: storageStatePath("STAFF") });

// The Next.js dev badge (dev server only) is not part of the app and can sit on the bottom bar.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    });
  });
});

const th = (value: number) => value.toLocaleString("th-TH");

test("the Dashboard menu item is the first item and opens /dashboard", async ({
  page,
}, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  await page.goto("/products");

  let menu = page.getByRole("navigation", { name: "เมนูหลัก" });
  if (mobile) {
    const bar = page.getByRole("navigation", { name: "เมนูมือถือ" });
    // The buttons are disabled until the page is hydrated.
    await expect(bar.getByRole("button", { name: "เมนู" })).toBeEnabled();
    await bar.getByRole("button", { name: "เมนู" }).click();
    menu = page.locator("#mobile-menu");
  }

  // Dashboard is the first link of the menu, and "สินค้า" (where we are) is the active one.
  const links = menu.getByRole("link");
  await expect(links.first()).toHaveText("Dashboard");
  await expect(
    menu.getByRole("link", { name: "สินค้า", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    menu.getByRole("link", { name: "Dashboard", exact: true }),
  ).not.toHaveAttribute("aria-current", "page");

  await menu.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // On the dashboard the item is highlighted (the phone panel closes after a link, so reopen it).
  if (mobile) {
    const bar = page.getByRole("navigation", { name: "เมนูมือถือ" });
    await bar.getByRole("button", { name: "เมนู" }).click();
    menu = page.locator("#mobile-menu");
  }
  await expect(
    menu.getByRole("link", { name: "Dashboard", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    menu.getByRole("link", { name: "สินค้า", exact: true }),
  ).not.toHaveAttribute("aria-current", "page");
});

test("both charts render with the numbers of the database", async ({
  page,
}) => {
  const api = await signInSeed("STAFF");
  const [kpis, movements, low, products] = await Promise.all([
    api.rpc("dashboard_stock_kpis", {}),
    api.rpc("dashboard_movements_daily", { p_days: 7 }),
    api.rpc("low_stock_products", { p_limit: 500 }),
    api
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true),
  ]);
  expect(kpis.error).toBeNull();
  expect(movements.error).toBeNull();
  expect(low.error).toBeNull();
  expect(products.error).toBeNull();
  const days = mapMovementDays(movements.data ?? []);
  expect(days).toHaveLength(7);
  const status = computeStockStatus({
    activeProducts: products.count ?? 0,
    skusWithStock: Number(kpis.data?.[0]?.active_skus_with_stock ?? 0),
    lowStock: countLowWithStock(low.data ?? []),
  });

  await page.goto("/dashboard");
  // the existing parts are still there
  await expect(page.getByTestId("kpi-units")).toBeVisible();
  await expect(page.getByTestId("kpi-pending-shipments")).toBeVisible();
  await expect(page.getByTestId("kpi-shipped-today")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "ความเคลื่อนไหวล่าสุด" }),
  ).toBeVisible();

  const movementSection = page.getByTestId("section-movements");
  await expect(
    movementSection.getByRole("heading", { name: "การเคลื่อนไหวสต็อก" }),
  ).toBeVisible();
  const totalIn = days.reduce((sum, d) => sum + d.qtyIn, 0);
  const totalOut = days.reduce((sum, d) => sum + d.qtyOut, 0);
  if (totalIn + totalOut === 0) {
    await expect(
      movementSection.getByText("ยังไม่มีการรับหรือส่งสินค้าใน 7 วันที่ผ่านมา"),
    ).toBeVisible();
  } else {
    const chart = movementSection.getByTestId("chart-movements");
    await expect(chart).toHaveAttribute(
      "aria-label",
      new RegExp(
        `รับเข้ารวม ${th(totalIn)} ชิ้น ส่งออกรวม ${th(totalOut)} ชิ้น`,
      ),
    );
    // legend and no money on the chart
    await expect(chart.getByText("รับเข้า (ชิ้น)").first()).toBeVisible();
    await expect(chart.getByText("ส่งออก (ชิ้น)").first()).toBeVisible();
    await expect(chart).not.toContainText("฿");
  }

  const statusSection = page.getByTestId("section-status");
  await expect(
    statusSection.getByRole("heading", { name: "สัดส่วนสถานะสินค้า" }),
  ).toBeVisible();
  if (status.total === 0) {
    await expect(
      statusSection.getByText("ยังไม่มีสินค้าที่ใช้งานอยู่"),
    ).toBeVisible();
  } else {
    await expect(statusSection.getByTestId("chart-status")).toHaveAttribute(
      "aria-label",
      new RegExp(`สินค้าทั้งหมด ${th(status.total)} รายการ`),
    );
    await expect(statusSection.getByTestId("status-total")).toHaveText(
      th(status.total),
    );
    for (const [key, label, count] of [
      ["normal", "ปกติ", status.normal],
      ["low", "ใกล้หมด", status.low],
      ["out", "หมดสต็อก", status.out],
    ] as const) {
      const row = statusSection.getByTestId(`status-${key}`);
      await expect(row).toContainText(label);
      await expect(row).toContainText(`${th(count)} รายการ`);
    }
  }
});

test("the dashboard fits the screen (screenshots)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "one run is enough");
  mkdirSync("docs/screenshots/dashboard", { recursive: true });
  for (const [name, width, height] of [
    ["desktop", 1280, 900],
    ["mobile", 375, 812],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/dashboard");
    await expect(page.getByTestId("section-status")).toBeVisible();
    await expect(page.getByTestId("chart-status")).toBeVisible();
    await expect(page.getByTestId("live-status").first()).toHaveAttribute(
      "data-status",
      "live",
      { timeout: 45_000 },
    );
    // A full-page shot would paste the fixed phone bar and the dev counter into the middle of
    // the page: take them out of the picture.
    await page.addStyleTag({
      content:
        '[data-testid=dev-channel-count]{display:none!important}div:has(> nav[aria-label="เมนูมือถือ"]){position:static!important}',
    });
    // the page never scrolls sideways
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: `docs/screenshots/dashboard/dashboard-${name}.png`,
      fullPage: true,
    });
  }
});
