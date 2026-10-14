import {
  IMAGE_MAX_EDGE,
  IMAGE_QUALITY,
  fitWithin,
  type ImageType,
} from "@/lib/product-image";

// Compresses a photo in the browser before it is uploaded (browser only). The picture is drawn on a
// canvas, so its orientation is applied (imageOrientation "from-image") and every EXIF tag, including
// the GPS position, is dropped by the re-encoding. The long edge is at most 1600 px; the result is
// WebP at 0.75, or JPEG at 0.75 when the browser cannot write WebP.
export type CompressedImage = { blob: Blob; type: ImageType };

function toBlob(
  canvas: HTMLCanvasElement,
  type: ImageType,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, IMAGE_QUALITY);
  });
}

export async function compressImage(file: File): Promise<CompressedImage> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    const size = fitWithin(bitmap.width, bitmap.height, IMAGE_MAX_EDGE);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const webp = await toBlob(canvas, "image/webp");
    // A browser that cannot write WebP answers with a PNG: use JPEG then.
    if (webp && webp.type === "image/webp") {
      return { blob: webp, type: "image/webp" };
    }
    const jpeg = await toBlob(canvas, "image/jpeg");
    if (!jpeg) throw new Error("the picture could not be encoded");
    return { blob: jpeg, type: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}
