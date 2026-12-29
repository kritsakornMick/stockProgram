// Product photos: the rules that are the same in the browser and on the server. The browser makes the
// picture small; the server checks it again before it is saved (src/lib/photos.ts).

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// The long edge of the stored photo, in pixels.
export const IMAGE_MAX_EDGE = 1600;
export const IMAGE_QUALITY = 0.75;
export const IMAGE_TYPES = ["image/webp", "image/jpeg"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export function imageExtension(type: ImageType): "webp" | "jpg" {
  return type === "image/webp" ? "webp" : "jpg";
}

// What the first bytes say the file is. The browser's content type is never trusted on its own:
// WebP starts with "RIFF....WEBP", JPEG with FF D8 FF.
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  return null;
}

export type ImageCheck =
  { ok: true; type: ImageType } | { ok: false; error: string };

// The server's check of an uploaded photo: size, declared type and real type must agree.
export function checkImageUpload(input: {
  size: number;
  declaredType: string;
  bytes: Uint8Array;
}): ImageCheck {
  if (input.size <= 0 || input.bytes.length === 0) {
    return { ok: false, error: "ไฟล์รูปว่างเปล่า" };
  }
  if (input.size > MAX_IMAGE_BYTES || input.bytes.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: "รูปใหญ่เกิน 2 MB" };
  }
  if (!(IMAGE_TYPES as readonly string[]).includes(input.declaredType)) {
    return { ok: false, error: "รองรับเฉพาะรูป WebP หรือ JPEG" };
  }
  const real = sniffImageType(input.bytes);
  if (real === null || real !== input.declaredType) {
    return { ok: false, error: "ไฟล์นี้ไม่ใช่รูปที่ถูกต้อง" };
  }
  return { ok: true, type: real };
}

// The size of a photo scaled down so its long edge is at most `max` (never scaled up). Whole pixels,
// at least 1.
export function fitWithin(
  width: number,
  height: number,
  max: number = IMAGE_MAX_EDGE,
): { width: number; height: number } {
  const longEdge = Math.max(width, height);
  if (longEdge <= max) return { width, height };
  const scale = max / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
