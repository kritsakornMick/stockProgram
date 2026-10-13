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

// Desktop: the three quick actions are in the header of every staff page. Phone: the same three
// are a bottom bar together with "เมนู" (docs/DESIGN.md v2.4).
test("the quick actions are on every staff page and lead to scan, quick receive and issue", async ({
  page,
}, testInfo) => {
  const mobile = testInfo.project.name === "mobile";
  const bar = mobile
    ? page.getByRole("navigation", { name: "เมนูมือถือ" })
    : page.getByTestId("quick-actions");

  for (const path of ["/dashboard", "/products", "/stock", "/reports"]) {
    await page.goto(path);
    await expect(bar.getByRole("link", { name: "สแกน" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "รับสินค้า" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "เบิกสินค้า" })).toBeVisible();
  }

  await bar.getByRole("link", { name: "สแกน" }).click();
  await expect(page).toHaveURL(/\/scan$/);
  await bar.getByRole("link", { name: "รับสินค้า" }).click();
  await expect(page).toHaveURL(/\/receiving\/quick$/);
  await bar.getByRole("link", { name: "เบิกสินค้า" }).click();
  await expect(page).toHaveURL(/\/issues$/);
});

test("the phone bottom bar has a menu with the six everyday items and เพิ่มเติม", async ({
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
    "สินค้า",
    "รับสินค้า",
    "เบิก/ขาย",
    "โอนย้าย",
    "สต็อกคงเหลือ",
    "รายงาน",
  ]) {
    await expect(
      menu.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  await expect(menu.getByRole("button", { name: "เพิ่มเติม" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "ออกจากระบบ" })).toBeVisible();

  await menu.getByRole("link", { name: "สต็อกคงเหลือ" }).click();
  await expect(page).toHaveURL(/\/stock/);
  // Following a link closes the panel.
  await expect(page.locator("#mobile-menu")).toHaveCount(0);
});
