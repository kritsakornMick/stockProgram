import { expect, test, type Page } from "@playwright/test";

import { adminApi } from "./helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// The one-click, read-only demo sign-in. It needs a web server started with DEMO_LOGIN_ENABLED=true
// (npm run test:e2e:demo -> playwright.demo.config.ts, which also sets the variable for this file).
// With the variable unset (the normal npm run test:e2e) only the "switch off" test runs. The demo
// accounts must exist: npm run demo:users.

const demoOn = process.env.DEMO_LOGIN_ENABLED === "true";
const READ_ONLY = "โหมดตัวอย่าง ดูได้อย่างเดียว ไม่สามารถบันทึกหรือแก้ไขข้อมูล";

test.use({ storageState: { cookies: [], origins: [] } });

async function openLogin(page: Page) {
  await page.goto("/login");
  // Wait for hydration: a click before it would do nothing.
  await page.waitForLoadState("networkidle");
}

async function signOut(page: Page, project: string) {
  // On a phone the sign-out button lives in the bottom "เมนู" panel.
  if (project === "mobile") {
    await page.getByRole("button", { name: "เมนู", exact: true }).click();
  }
  await page
    .getByRole("button", { name: "ออกจากระบบ" })
    .locator("visible=true")
    .click();
  await expect(page).toHaveURL(/\/login$/);
}

test.describe("with DEMO_LOGIN_ENABLED off", () => {
  test.skip(demoOn, "runs only against a server where the switch is off");

  test("the login page shows no demo buttons", async ({ page }) => {
    await openLogin(page);
    await expect(
      page.getByRole("button", { name: "เข้าสู่ระบบ" }),
    ).toBeVisible();
    await expect(page.getByTestId("demo-login")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /เข้าดูตัวอย่าง/ }),
    ).toHaveCount(0);
  });
});

test.describe("with DEMO_LOGIN_ENABLED on", () => {
  test.skip(!demoOn, "needs the server started by npm run test:e2e:demo");
  test.describe.configure({ mode: "serial" });

  let fx: StockFixture;
  test.beforeAll(async ({}, testInfo) => {
    const tag =
      `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
    fx = await createStockFixture(`DEMO${tag}`);
  });

  test("staff: one click, a banner, nothing can be saved; then the customer demo", async ({
    page,
  }, testInfo) => {
    await openLogin(page);
    await expect(page.getByTestId("demo-login")).toBeVisible();
    await expect(
      page.getByText("บัญชีตัวอย่าง ดูได้อย่างเดียว ไม่สามารถแก้ไขข้อมูล"),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "เข้าดูตัวอย่าง (พนักงาน)" })
      .click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId("demo-banner")).toHaveText(
      "โหมดตัวอย่าง: ดูได้อย่างเดียว",
    );

    // A quick receive is refused by the database and the screen says so.
    await page.goto("/receiving/quick");
    const warehouse = page.getByTestId("quick-warehouse");
    if (await warehouse.count()) await warehouse.selectOption(fx.warehouse.id);
    const scan = page.getByTestId("scan-input");
    await scan.fill(fx.p1.sku);
    await scan.press("Enter");
    await expect(page.getByTestId("product-sku")).toHaveText(fx.p1.sku);
    await page.locator("#quick-qty").fill("3");
    await page.locator("#quick-qty").press("Enter");
    await expect(page.getByText(READ_ONLY)).toBeVisible();

    const db = adminApi();
    const { data: stock } = await db
      .from("stock_levels")
      .select("on_hand")
      .eq("product_id", fx.p1.id);
    expect(
      ((stock ?? []) as { on_hand: number }[]).reduce(
        (n, row) => n + row.on_hand,
        0,
      ),
    ).toBe(0);

    await signOut(page, testInfo.project.name);

    // The customer demo lands on the portal, also with the banner.
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "เข้าดูตัวอย่าง (ลูกค้า)" }).click();
    await expect(page).toHaveURL(/\/portal$/);
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.getByTestId("portal")).toBeVisible();

    // The customer cannot open the staff area.
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/portal$/);
  });
});
