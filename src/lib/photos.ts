import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { imageExtension, type ImageType } from "@/lib/product-image";

// Product photos are plain files on the server: DATA_DIR/photos/<random id>.webp. The backup copies
// this folder together with the database (compose.yaml).

const FILE_NAME = /^[0-9a-f-]{36}\.(webp|jpg)$/;

function folder(): string {
  return path.resolve(process.env.DATA_DIR ?? "data", "photos");
}

export async function savePhoto(
  bytes: Uint8Array,
  type: ImageType,
): Promise<string> {
  const name = `${randomUUID()}.${imageExtension(type)}`;
  await mkdir(folder(), { recursive: true });
  await writeFile(path.join(folder(), name), bytes, { flag: "wx" });
  return name;
}

export async function deletePhoto(name: string): Promise<void> {
  if (FILE_NAME.test(name))
    await rm(path.join(folder(), name), { force: true });
}

export async function readPhoto(
  name: string,
): Promise<{ bytes: Buffer; type: ImageType } | null> {
  // Only names this app makes: nothing like ../ can reach the disk.
  if (!FILE_NAME.test(name)) return null;
  try {
    return {
      bytes: await readFile(path.join(folder(), name)),
      type: name.endsWith(".webp") ? "image/webp" : "image/jpeg",
    };
  } catch {
    return null;
  }
}
