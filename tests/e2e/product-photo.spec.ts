import {
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { expect, test, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";

import { connectDb } from "../../scripts/lib/db";
import { storageStatePath } from "./auth-state";

test.use({ storageState: storageStatePath("STAFF") });

// The photo of a product goes the whole way: the browser shrinks a small picture, the staff-only
// route stores it in the private R2 bucket, the product page shows it through a presigned link, and
// removing it deletes the object again. The test also removes what it created in R2 (and the product
// is removed by the global teardown, like every E2E- product).

const hasR2 = Boolean(
  process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET,
);

function r2() {
  return {
    bucket: process.env.R2_BUCKET ?? "",
    client: new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
      },
    }),
  };
}

async function objectExists(key: string): Promise<boolean> {
  const { client, bucket } = r2();
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })
      .$metadata?.httpStatusCode;
    if (status === 404) return false;
    throw error;
  }
}

async function dropObject(key: string): Promise<void> {
  const { client, bucket } = r2();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

async function imageKeyOf(productId: string): Promise<string | null> {
  const db = await connectDb();
  try {
    const { rows } = await db.query<{ image_key: string | null }>(
      "select image_key from public.products where id = $1",
      [productId],
    );
    return rows[0]?.image_key ?? null;
  } finally {
    await db.end();
  }
}

// A valid 48 x 48 PNG (a colour gradient), built here so no binary fixture is kept in the repo.
function smallPng(): Buffer {
  const size = 48;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows: number[] = [];
  for (let y = 0; y < size; y++) {
    rows.push(0); // filter: none
    for (let x = 0; x < size; x++) rows.push(x * 5, y * 5, 160);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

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
