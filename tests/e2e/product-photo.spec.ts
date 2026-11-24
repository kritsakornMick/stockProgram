import { expect, test, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import {
  dropObject,
  hasR2,
  imageKeyOf,
  objectExists,
  smallPng,
} from "./photo-helpers";

test.use({ storageState: storageStatePath("STAFF") });

// The photo of a product goes the whole way: the browser shrinks a small picture, the staff-only
// route stores it in the private R2 bucket, the product page shows it through a presigned link, and
// removing it deletes the object again. The test also removes what it created in R2 (and the product
// is removed by the global teardown, like every E2E- product).

async function shownPhoto(page: Page) {
  // the picture really loaded from the presigned link
  const thumb = page.locator(
    '[data-testid="product-thumb"][data-has-image="true"] img',
  );
  await expect(thumb.first()).toBeVisible();
  await expect
    .poll(() =>
      thumb.first().evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

test("a product photo is uploaded to R2, shown, and deleted again", async ({
  page,
}, testInfo) => {
  test.skip(!hasR2, "R2 is not set up in .env.local");
  const sku = `E2E-PH${testInfo.project.name.slice(0, 1).toUpperCase()}-${Date.now()}`;
  let productId: string | null = null;
  let key: string | null = null;

  try {
    await page.goto("/products/new");
    const options = await page
      .getByLabel("เจ้าของสินค้า")
      .locator("option")
      .allTextContents();
    const brand = options.find((text) => text.startsWith("BRAND-DEMO"));
    expect(brand).toBeTruthy();
    await page
      .getByLabel("เจ้าของสินค้า")
      .selectOption({ label: brand as string });
    await page.getByLabel("รหัสสินค้า (ใช้เป็นบาร์โค้ด)").fill(sku);
    await page.getByLabel("ชื่อสินค้า").fill("สินค้าทดสอบรูป (E2E)");
    await page.getByTestId("product-photo-input").setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: smallPng(),
    });
    await expect(page.getByText("รูปจะถูกบันทึกเมื่อกด บันทึก")).toBeVisible();

    const upload = page.waitForResponse(
      (response) =>
        /\/api\/products\/[0-9a-f-]{36}\/image$/.test(response.url()) &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "เพิ่มสินค้า" }).click();
    const response = await upload;
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
    productId = page.url().split("/").pop() ?? null;
    expect(productId).toBeTruthy();

    // stored: the key is saved on the product and the object is in the bucket
    key = await imageKeyOf(productId as string);
    expect(key).toMatch(
      new RegExp(`^products/${productId}/[0-9a-f-]{36}\\.(webp|jpg)$`),
    );
    expect(await objectExists(key as string)).toBe(true);

    // displayed: the product page loads the picture from the presigned link
    await page.reload();
    await shownPhoto(page);

    // deleted: remove the photo on the edit form, the object goes too
    await page.goto(`/products/${productId}/edit`);
    await shownPhoto(page);
    const removal = page.waitForResponse(
      (res) =>
        /\/api\/products\/[0-9a-f-]{36}\/image$/.test(res.url()) &&
        res.request().method() === "DELETE",
    );
    await page.getByRole("button", { name: "ลบรูป" }).click();
    await page.getByRole("button", { name: "บันทึก", exact: true }).click();
    expect((await removal).status()).toBe(200);

    await expect.poll(() => imageKeyOf(productId as string)).toBeNull();
    await expect.poll(() => objectExists(key as string)).toBe(false);
    await page.goto(`/products/${productId}`);
    await expect(
      page.locator('[data-testid="product-thumb"][data-has-image="true"]'),
    ).toHaveCount(0);
  } finally {
    // never leave a test object in the bucket, even when an assertion failed half way
    const saved = productId ? await imageKeyOf(productId) : null;
    for (const object of new Set([key, saved])) {
      if (object && (await objectExists(object))) await dropObject(object);
    }
  }
});
