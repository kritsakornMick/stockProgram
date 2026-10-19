import { describe, expect, it } from "vitest";

import {
  IMAGE_MAX_EDGE,
  MAX_IMAGE_BYTES,
  checkImageUpload,
  fitWithin,
  imageExtension,
  isProductImageKey,
  isSameImage,
  keyBelongsToProduct,
  nextShownUrl,
  productImageKey,
  sniffImageType,
} from "@/lib/product-image";

const PRODUCT = "0b7c3b5e-6d0e-4f43-9d5e-1f4a8c2e7a10";
const FILE = "7f3c1a52-9b64-4c7d-8e21-3d5a6b7c8d90";

const webp = (length = 40) => {
  const bytes = new Uint8Array(length);
  bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  return bytes;
};
const jpeg = (length = 40) => {
  const bytes = new Uint8Array(length);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
};

describe("product image key", () => {
  it("builds products/<product>/<file>.webp or .jpg", () => {
    expect(productImageKey(PRODUCT, FILE, "image/webp")).toBe(
      `products/${PRODUCT}/${FILE}.webp`,
    );
    expect(productImageKey(PRODUCT, FILE, "image/jpeg")).toBe(
      `products/${PRODUCT}/${FILE}.jpg`,
    );
    expect(imageExtension("image/webp")).toBe("webp");
    expect(imageExtension("image/jpeg")).toBe("jpg");
  });

  it("accepts only the shape of the database constraint", () => {
    expect(isProductImageKey(`products/${PRODUCT}/${FILE}.webp`)).toBe(true);
    expect(isProductImageKey(`products/${PRODUCT}/${FILE}.jpg`)).toBe(true);
    for (const bad of [
      "",
      `products/${PRODUCT}/${FILE}.png`,
      `products/${PRODUCT}/${FILE}.jpeg`,
      `products/${PRODUCT}/${FILE}.webp/extra`,
      `products/${PRODUCT}/../${FILE}.webp`,
      `/products/${PRODUCT}/${FILE}.webp`,
      `product/${PRODUCT}/${FILE}.webp`,
      `products/${PRODUCT}/${FILE}.WEBP`,
      `products/${PRODUCT.toUpperCase()}/${FILE}.webp`,
      `products/short/${FILE}.webp`,
      `other/${PRODUCT}/${FILE}.webp`,
      null,
      42,
    ]) {
      expect(isProductImageKey(bad)).toBe(false);
    }
  });

  it("a key may only be saved on the product whose folder it is in", () => {
    const key = productImageKey(PRODUCT, FILE, "image/webp");
    expect(keyBelongsToProduct(key, PRODUCT)).toBe(true);
    expect(keyBelongsToProduct(key, FILE)).toBe(false);
    expect(keyBelongsToProduct("products/x/y.webp", PRODUCT)).toBe(false);
  });
});

describe("sniffImageType", () => {
  it("reads WebP and JPEG from the first bytes", () => {
    expect(sniffImageType(webp())).toBe("image/webp");
    expect(sniffImageType(jpeg())).toBe("image/jpeg");
  });

  it("refuses anything else", () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(sniffImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull();
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
  });
});

describe("checkImageUpload", () => {
  it("accepts a real WebP or JPEG within 2 MB", () => {
    expect(
      checkImageUpload({
        size: 40,
        declaredType: "image/webp",
        bytes: webp(),
      }),
    ).toEqual({ ok: true, type: "image/webp" });
    expect(
      checkImageUpload({
        size: 40,
        declaredType: "image/jpeg",
        bytes: jpeg(),
      }),
    ).toEqual({ ok: true, type: "image/jpeg" });
  });

  it("refuses a file over 2 MB, an empty file and a type that is not allowed", () => {
    const big = webp(MAX_IMAGE_BYTES + 1);
    expect(
      checkImageUpload({
        size: big.length,
        declaredType: "image/webp",
        bytes: big,
      }).ok,
    ).toBe(false);
    expect(
      checkImageUpload({
        size: 0,
        declaredType: "image/webp",
        bytes: new Uint8Array(0),
      }).ok,
    ).toBe(false);
    expect(
      checkImageUpload({
        size: 40,
        declaredType: "image/png",
        bytes: webp(),
      }).ok,
    ).toBe(false);
  });

  it("refuses a file whose real type is not the declared one", () => {
    expect(
      checkImageUpload({
        size: 40,
        declaredType: "image/webp",
        bytes: jpeg(),
      }).ok,
    ).toBe(false);
    expect(
      checkImageUpload({
        size: 40,
        declaredType: "image/jpeg",
        bytes: new TextEncoder().encode("not an image at all, just text"),
      }).ok,
    ).toBe(false);
  });

  it("takes exactly 2 MB", () => {
    const edge = webp(MAX_IMAGE_BYTES);
    expect(
      checkImageUpload({
        size: edge.length,
        declaredType: "image/webp",
        bytes: edge,
      }).ok,
    ).toBe(true);
  });
});

describe("fitWithin", () => {
  it("keeps a small photo as it is and never scales up", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(IMAGE_MAX_EDGE, 10)).toEqual({
      width: IMAGE_MAX_EDGE,
      height: 10,
    });
  });

  it("scales the long edge down to 1600 and keeps the proportion", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(1601, 1601)).toEqual({ width: 1600, height: 1600 });
  });

  it("never makes a side smaller than one pixel", () => {
    expect(fitWithin(100_000, 1)).toEqual({ width: 1600, height: 1 });
  });
});

const LINK = (file: string, stamp: string) =>
  `https://acct.r2.example/bucket/products/${PRODUCT}/${file}.webp?X-Amz-Date=${stamp}&X-Amz-Signature=abc`;

describe("isSameImage", () => {
  it("ignores the signature and the date of a presigned link", () => {
    expect(isSameImage(LINK(FILE, "1"), LINK(FILE, "2"))).toBe(true);
  });

  it("tells two photos apart by their path", () => {
    expect(
      isSameImage(
        LINK(FILE, "1"),
        LINK("11111111-2222-4333-8444-555555555555", "1"),
      ),
    ).toBe(false);
  });
});

describe("nextShownUrl", () => {
  const first = LINK(FILE, "1");
  const refreshed = LINK(FILE, "2");
  const other = LINK("11111111-2222-4333-8444-555555555555", "2");

  it("keeps the link that is shown when a refresh brings another link of the same photo", () => {
    expect(nextShownUrl(first, refreshed, null)).toBe(first);
  });

  it("takes the new link when the shown one failed to load (it expired)", () => {
    expect(nextShownUrl(first, refreshed, first)).toBe(refreshed);
  });

  it("follows a photo that was replaced, added or removed", () => {
    expect(nextShownUrl(first, other, null)).toBe(other);
    expect(nextShownUrl(null, first, null)).toBe(first);
    expect(nextShownUrl(first, null, null)).toBeNull();
    expect(nextShownUrl(null, null, null)).toBeNull();
  });
});
