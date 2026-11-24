import "server-only";

import {
  DeleteObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { serverEnv } from "@/lib/env.server";
import { IMAGE_URL_SECONDS, type ImageType } from "@/lib/product-image";

// Cloudflare R2, the private bucket of product photos (S3 compatible API, region "auto"). Used on
// the server only; the keys never reach the browser. Without all four R2_* variables the photo
// feature is off: the controls are hidden and a placeholder is shown (docs/STANDARDS.md §2).

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

export function r2Config(): R2Config | null {
  const {
    R2_ACCOUNT_ID: accountId,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
    R2_BUCKET: bucket,
  } = serverEnv;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export function photosEnabled(): boolean {
  return r2Config() !== null;
}

let cached: { client: S3Client; bucket: string } | null = null;

function connection(): { client: S3Client; bucket: string } | null {
  const config = r2Config();
  if (!config) return null;
  if (!cached) {
    cached = {
      bucket: config.bucket,
      client: new S3Client({
        region: "auto",
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      }),
    };
  }
  return cached;
}

// A link to a photo that works for one hour. Signing needs no network call. Null when R2 is not set up.
export async function presignImage(key: string): Promise<string | null> {
  const target = connection();
  if (!target) return null;
  return getSignedUrl(
    target.client,
    new GetObjectCommand({ Bucket: target.bucket, Key: key }),
    { expiresIn: IMAGE_URL_SECONDS },
  );
}

export async function putImage(
  key: string,
  body: Uint8Array,
  type: ImageType,
): Promise<boolean> {
  return putFile(key, body, type);
}

// Delivery proofs use the same private bucket and may also be PDFs.
export async function putFile(
  key: string,
  body: Uint8Array,
  type: ImageType | "application/pdf",
): Promise<boolean> {
  const target = connection();
  if (!target) return false;
  await target.client.send(
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: key,
      Body: body,
      ContentType: type,
      CacheControl: "private, max-age=31536000, immutable",
    }),
  );
  return true;
}

export async function deleteImage(key: string): Promise<void> {
  const target = connection();
  if (!target) return;
  await target.client.send(
    new DeleteObjectCommand({ Bucket: target.bucket, Key: key }),
  );
}
