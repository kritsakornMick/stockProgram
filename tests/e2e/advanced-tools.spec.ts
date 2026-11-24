import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { setFeatureSwitch } from "./helpers";

test.use({ storageState: storageStatePath("ADMIN") });

// The tools the simple flow hides sit behind one switch (feature_advanced_tools, off in the dev
// database). With it off their pages answer 404 and their downloads answer 404; with it on they
// open and appear in the menu. The global setup pins the switch ON for the other specs; this one
// turns it off for a while and puts it back.

const PAGES = [
  "/scan",
  "/scan/move",
  "/labels",
  "/stock/import",
  "/admin/warehouses",
  "/reports/client",
  "/reports/sales",
  "/reports/value-by-activity",
  "/reports/loss-value",
  "/reports/aging",
  "/reports/expiring",
];

const DOWNLOADS = [
  "/api/reports/client/stock",
  "/api/reports/sales?from=2026-01-01&to=2026-01-31",
  "/api/reports/aging",
  "/api/reports/expiring",
];

let previous = true;

test.describe.configure({ mode: "serial" });

test.describe("with the switch off", () => {
  test.beforeAll(async () => {
    previous = await setFeatureSwitch("feature_advanced_tools", false);
  });
  test.afterAll(async () => {
    await setFeatureSwitch("feature_advanced_tools", previous);
  });

  for (const path of PAGES) {
    test(`${path} is not found`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByTestId("not-found")).toBeVisible();
    });
  }

  test("the downloads answer 404", async ({ request }) => {
    for (const path of DOWNLOADS) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
    }
  });

  test("the menu and the report hub do not list them", async ({ page }) => {
    await page.goto("/reports");
    await expect(page.getByTestId("reports-index")).toBeVisible();
    for (const href of [
      "/reports/sales",
      "/reports/aging",
      "/reports/client",
    ]) {
      await expect(page.locator(`a[href="${href}"]`)).toHaveCount(0);
    }
    await expect(page.locator('a[href="/scan/move"]')).toHaveCount(0);
  });

  test("the simple reports still open", async ({ page }) => {
    for (const path of ["/reports/valuation", "/reports/movements"]) {
      await page.goto(path);
      await expect(page.getByTestId("not-found")).toHaveCount(0);
    }
  });
});

test.describe("with the switch on", () => {
  test.beforeAll(async () => {
    previous = await setFeatureSwitch("feature_advanced_tools", true);
  });
  test.afterAll(async () => {
    await setFeatureSwitch("feature_advanced_tools", previous);
  });

  test("the pages open and the report hub lists the extra reports", async ({
    page,
  }) => {
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.getByTestId("not-found"), path).toHaveCount(0);
    }
    await page.goto("/reports");
    for (const href of [
      "/reports/sales",
      "/reports/aging",
      "/reports/client",
    ]) {
      await expect(page.locator(`a[href="${href}"]`).first()).toBeVisible();
    }
  });
});
