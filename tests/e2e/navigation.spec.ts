import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";

test.use({ storageState: storageStatePath("STAFF") });

// The Next.js dev badge (dev server only) is not part of the app. Its position is saved by the dev
// server in .next/dev/cache/next-devtools-config.json whenever somebody moves it, and that saved
// value beats devIndicators.position of next.config.ts: it can sit on the first item of the phone
// bottom bar and swallow the click. This test is about the bar, so the badge is hidden.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    });
  });
});

// Desktop: the two quick actions are in the header of every staff page. Phone: they are the
// bottom bar together with "สต็อก" and "เมนู" (docs/DESIGN.md).
test("the quick actions are on every staff page and lead to receive and ship out", async ({
  page,
}, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  const bar = mobile
    ? page.getByRole("navigation", { name: "เมนูมือถือ" })
    : page.getByTestId("quick-actions");

  for (const path of ["/dashboard", "/products", "/stock", "/reports"]) {
    await page.goto(path);
    await expect(bar.getByRole("link", { name: "รับสินค้า" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "ส่งของออก" })).toBeVisible();
    // the old quick actions are gone
    await expect(bar.getByRole("link", { name: "สแกน" })).toHaveCount(0);
    await expect(bar.getByRole("link", { name: "เบิกสินค้า" })).toHaveCount(0);
  }

  await bar.getByRole("link", { name: "รับสินค้า" }).click();
  await expect(page).toHaveURL(/\/receiving\/quick$/);
  await bar.getByRole("link", { name: "ส่งของออก" }).click();
  await expect(page).toHaveURL(/\/shipments\/new$/);
});

test("the phone bottom bar has a menu with the six everyday items", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "phone only");

  await page.goto("/dashboard");
  const bar = page.getByRole("navigation", { name: "เมนูมือถือ" });
  // The buttons are disabled until the page is hydrated.
  await expect(bar.getByRole("button", { name: "เมนู" })).toBeEnabled();
  await bar.getByRole("button", { name: "เมนู" }).click();

  const menu = page.locator("#mobile-menu");
  for (const label of [
    "Dashboard",
    "สินค้า",
    "รับสินค้า",
    "ส่งของออก",
    "สต็อกคงเหลือ",
    "รายงาน",
  ]) {
    await expect(
      menu.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  // the screens of the hidden features are not in the menu
  for (const label of ["โอนย้าย", "เบิก/ขาย", "สแกน"]) {
    await expect(
      menu.getByRole("link", { name: label, exact: true }),
    ).toHaveCount(0);
  }
  await expect(menu.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();

  await menu.getByRole("link", { name: "สต็อกคงเหลือ" }).click();
  await expect(page).toHaveURL(/\/stock/);
  // Following a link closes the panel.
  await expect(page.locator("#mobile-menu")).toHaveCount(0);
});
