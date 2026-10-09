import { expect, test } from "@playwright/test";

import { storageStatePath } from "./auth-state";

test.use({ storageState: storageStatePath("CUSTOMER_BRAND") });

// The brand-owner portal after the simplification (docs/phase-3b F7): four KPIs, then the stock
// by product with an expandable lot view.
test("the portal shows four KPIs and the stock by product with lots that open", async ({
  page,
}) => {
  await page.goto("/portal");
  for (const id of ["total", "value", "sales", "attention"]) {
    await expect(page.getByTestId(`portal-kpi-${id}`)).toBeVisible();
  }
  for (const id of ["near", "expired", "received", "issued", "open", "skus"]) {
    await expect(page.getByTestId(`portal-kpi-${id}`)).toHaveCount(0);
  }

  const table = page.getByTestId("portal-stock-table");
  await expect(table).toBeVisible();
  // The label changes between "ดู" and "ซ่อน", so the button is found by its state attribute.
  const opener = table.locator("button[aria-expanded]").first();
  await expect(opener).toBeVisible();
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  await expect(table.getByText("Lot No.", { exact: false })).toBeVisible();
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
});
