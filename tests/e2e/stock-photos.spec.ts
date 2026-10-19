import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { storageStatePath } from "./auth-state";
import { adminApi, fillLogin } from "./helpers";
import {
  dropObject,
  hasR2,
  imageKeyOf,
  objectExists,
  putPhoto,
  smallPng,
} from "./photo-helpers";
import {
  createPlainProduct,
  createPortalUser,
  openReceipt,
  receiveEa,
  signInApi,
  signInSeed,
  type PortalUser,
} from "./realtime-helpers";
import { createStockFixture, type StockFixture } from "./stock-fixtures";

// Product photos on the stock screens: a thumbnail (the photo, or the box icon) in front of every
// product on the staff stock list and on the brand owner's "สต็อกของฉัน" tab. Everything is named
// E2E-... and removed by the global teardown; the test photo is removed from R2 by this spec.

test.describe.configure({ mode: "serial" });

let fx: StockFixture;
let tag = "";
let portalUser: PortalUser;
// A second product of merchant A that never gets a photo (P2 needs a lot number, so it is not used).
const plain = { id: "", sku: "" };
let photoKey: string | null = null;

test.beforeAll(async ({}, testInfo) => {
  tag =
    `${testInfo.project.name === "mobile" ? "M" : "D"}${Date.now().toString(36).slice(-6)}`.toUpperCase();
  fx = await createStockFixture(tag);
  const staffApi = await signInSeed("STAFF");
  const receipt = await openReceipt(staffApi, fx, `INV-E2E-PH-${tag}`);
  await receiveEa(staffApi, receipt, fx.p1.id, fx.receiving.id, 10);
  plain.sku = `E2E-PX-${tag}`;
  plain.id = await createPlainProduct(fx, plain.sku);
  await receiveEa(staffApi, receipt, plain.id, fx.receiving.id, 5);
  portalUser = await createPortalUser(fx, `ph${tag}`);
});

test.afterAll(async () => {
  // never leave a test object in the bucket, even when an assertion failed half way
  if (photoKey && (await objectExists(photoKey))) await dropObject(photoKey);
});

function staffRow(page: Page, sku: string): Locator {
  return page.locator(`[data-testid="stock-product-row"][data-sku="${sku}"]`);
}

function portalRow(page: Page, sku: string): Locator {
  return page
    .getByTestId("portal-stock-table")
    .locator("tr", { hasText: sku })
    .first();
}

// The picture really loaded from the presigned link.
async function expectImageLoaded(img: Locator) {
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}

// A screenshot with the top of the table at the top of the screen (on a phone the filters fill it).
async function shootTable(page: Page, testId: string, path: string) {
  await page
    .getByTestId(testId)
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path });
}

async function expectPhoto(thumb: Locator) {
  await expect(thumb).toHaveAttribute("data-has-image", "true");
  await expectImageLoaded(thumb.locator("img"));
}

async function expectPlaceholder(thumb: Locator) {
  await expect(thumb).toBeVisible();
  await expect(thumb).toHaveAttribute("data-has-image", "false");
  await expect(thumb.locator("img")).toHaveCount(0);
}

test("every product on the stock list and on the portal stock tab has a thumbnail; without a photo it is the box icon", async ({
  browser,
}) => {
  const staff = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await staff.newPage();
  try {
    await page.goto(`/stock?customer=${fx.customerA.id}`);
    for (const sku of [fx.p1.sku, plain.sku]) {
      const row = staffRow(page, sku);
      await expect(row).toBeVisible();
      await expectPlaceholder(row.getByTestId("product-thumb"));
      // nothing to enlarge without a photo
      await expect(row.getByTestId("product-thumb-open")).toHaveCount(0);
    }
  } finally {
    await staff.close();
  }

  const owner = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const portal = await owner.newPage();
  try {
    await fillLogin(portal, portalUser.email, portalUser.password);
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 60_000 });
    await portal.goto("/portal?tab=stock");
    await expect(portal.getByTestId("portal-stock-table")).toBeVisible();
    for (const sku of [fx.p1.sku, plain.sku]) {
      await expectPlaceholder(
        portalRow(portal, sku).getByTestId("product-thumb"),
      );
    }
    // still no money on the portal
    expect(await portal.content()).not.toContain("฿");
  } finally {
    await owner.close();
  }
});

test("a product photo shows on the stock list and the portal, enlarges on click, and the row still opens", async ({
  browser,
}, testInfo) => {
  test.skip(!hasR2, "R2 is not set up in .env.local");
  mkdirSync("docs/screenshots/stock-photos", { recursive: true });

  // put a photo on P1 as the product page leaves it: an object in the bucket and its key on the product
  photoKey = `products/${fx.p1.id}/${randomUUID()}.jpg`;
  await putPhoto(photoKey, smallPng());
  const saved = await adminApi()
    .from("products")
    .update({ image_key: photoKey })
    .eq("id", fx.p1.id);
  expect(saved.error).toBeNull();
  expect(await imageKeyOf(fx.p1.id)).toBe(photoKey);

  const staff = await browser.newContext({
    storageState: storageStatePath("STAFF"),
  });
  const page = await staff.newPage();
  try {
    // the links of the whole page come with the page: the browser sends no request of its own for them
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") posts.push(request.url());
    });
    await page.goto(`/stock?customer=${fx.customerA.id}`);
    const withPhoto = staffRow(page, fx.p1.sku);
    await expectPhoto(withPhoto.getByTestId("product-thumb"));
    const img = withPhoto.locator("img");
    await expect(img).toHaveAttribute("alt", fx.p1.name);
    await expect(img).toHaveAttribute("loading", "lazy");
    await expect(img).toHaveAttribute("width", /\d+/);
    await expect(img).toHaveAttribute("height", /\d+/);
    // the product without a photo keeps the box icon next to it
    await expectPlaceholder(
      staffRow(page, plain.sku).getByTestId("product-thumb"),
    );
    expect(posts).toEqual([]);
    await shootTable(
      page,
      "stock-product-table",
      `docs/screenshots/stock-photos/stock-${testInfo.project.name}.png`,
    );

    // clicking the photo opens a larger preview and does not open the row
    await withPhoto.getByTestId("product-thumb-open").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(fx.p1.name);
    await expectImageLoaded(dialog.getByTestId("product-photo-large"));
    await page.screenshot({
      path: `docs/screenshots/stock-photos/stock-preview-${testInfo.project.name}.png`,
    });
    await expect(page.getByTestId("stock-product-detail")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // the close button works too
    await withPhoto.getByTestId("product-thumb-open").click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "ปิด" }).click();
    await expect(dialog).toHaveCount(0);

    // the row keeps its own behaviour: the arrow opens its locations
    await withPhoto
      .getByRole("button", { name: `ดูตำแหน่งและล็อตของ ${fx.p1.sku}` })
      .click();
    await expect(page.getByTestId("stock-product-detail")).toBeVisible();
  } finally {
    await staff.close();
  }

  const owner = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const portal = await owner.newPage();
  try {
    await fillLogin(portal, portalUser.email, portalUser.password);
    await expect(portal).toHaveURL(/\/portal$/, { timeout: 60_000 });
    await portal.goto("/portal?tab=stock");
    const withPhoto = portalRow(portal, fx.p1.sku);
    await expectPhoto(withPhoto.getByTestId("product-thumb"));
    await expect(withPhoto.locator("img")).toHaveAttribute("alt", fx.p1.name);
    await expectPlaceholder(
      portalRow(portal, plain.sku).getByTestId("product-thumb"),
    );
    expect(await portal.content()).not.toContain("฿");
    await shootTable(
      portal,
      "portal-stock-table",
      `docs/screenshots/stock-photos/portal-${testInfo.project.name}.png`,
    );

    await withPhoto.getByTestId("product-thumb-open").click();
    await expect(portal.getByRole("dialog")).toBeVisible();
    await portal.keyboard.press("Escape");
    await expect(portal.getByRole("dialog")).toHaveCount(0);
  } finally {
    await owner.close();
  }
});

test("a customer cannot read the photo key of a product of another customer", async () => {
  // a photo key on the product of merchant B (only the key is needed: row-level security is under test)
  const otherKey = `products/${fx.pb.id}/${randomUUID()}.jpg`;
  const saved = await adminApi()
    .from("products")
    .update({ image_key: otherKey })
    .eq("id", fx.pb.id);
  expect(saved.error).toBeNull();

  const api = await signInApi(portalUser.email, portalUser.password);
  const visible = await api
    .from("products")
    .select("sku, image_key")
    .in("sku", [fx.p1.sku, fx.pb.sku]);
  expect(visible.error).toBeNull();
  expect(visible.data?.map((row) => row.sku)).toEqual([fx.p1.sku]);
});
