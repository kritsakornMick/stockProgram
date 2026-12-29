"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { allowedUser, type CurrentUser } from "@/lib/auth";
import { query, transaction } from "@/lib/db";
import { errorMessage, type Result } from "@/lib/errors";
import {
  parseImportFile,
  type ImportError,
  type ImportOutcome,
} from "@/lib/import-file";
import { deletePhoto, savePhoto } from "@/lib/photos";
import { checkImageUpload } from "@/lib/product-image";
import { getProduct, listCategories } from "@/lib/queries";
import { cleanScan } from "@/lib/scan";
import { MAX_FILE_BYTES } from "@/lib/table-file";

const NO_ACCESS = {
  ok: false,
  error: "หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่",
} as const;

const size = z.number().int().min(2).max(100_000).nullable();
const code = z.string().max(64).transform(cleanScan);

const productSchema = z.object({
  id: z.uuid().nullable(),
  categoryId: z.number().int().min(1).max(1000),
  code,
  name: z.string().trim().min(1).max(200),
  barcode: code.transform((value) => value || null),
  piecesPerPack: size,
  piecesPerCarton: size,
  tracksExpiry: z.boolean(),
  lowStockAt: z.number().int().min(0).max(10_000_000),
  note: z
    .string()
    .trim()
    .max(500)
    .transform((value) => value || null),
  isActive: z.boolean(),
});

export async function saveProductAction(
  input: z.input<typeof productSchema>,
): Promise<Result<{ id: string }>> {
  const user = await allowedUser();
  if (!user) return NO_ACCESS;
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return {
      ok: false,
      error:
        field === "name"
          ? "กรุณาใส่ชื่อสินค้า"
          : field === "piecesPerPack" || field === "piecesPerCarton"
            ? "จำนวนชิ้นต่อแพ็คหรือลังต้องเป็นจำนวนเต็มตั้งแต่ 2 ขึ้นไป"
            : "กรุณาตรวจข้อมูลที่กรอกอีกครั้ง",
    };
  }
  const value = parsed.data;
  if (
    value.piecesPerPack !== null &&
    value.piecesPerCarton !== null &&
    value.piecesPerCarton <= value.piecesPerPack
  ) {
    return { ok: false, error: "จำนวนชิ้นต่อลังต้องมากกว่าต่อแพ็ค" };
  }
  if (value.id && !value.code) {
    return { ok: false, error: "กรุณาใส่รหัสสินค้า" };
  }

  const fields = [
    value.categoryId,
    value.code,
    value.name,
    value.barcode,
    value.piecesPerPack,
    value.piecesPerCarton,
    value.tracksExpiry,
    value.lowStockAt,
    value.note,
  ];
  try {
    const id = await transaction(async (tx) => {
      const [row] = value.id
        ? await tx<{ id: string; code: string }>(
            `update products
                set category_id = $1, code = $2, name = $3, barcode = $4, pieces_per_pack = $5,
                    pieces_per_carton = $6, tracks_expiry = $7, low_stock_at = $8, note = $9, is_active = $10
              where id = $11 returning id, code`,
            [...fields, value.isActive, value.id],
          )
        : await tx<{ id: string; code: string }>(
            `insert into products (category_id, code, name, barcode, pieces_per_pack, pieces_per_carton,
                                   tracks_expiry, low_stock_at, note)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id, code`,
            fields,
          );
      if (!row) return null;
      await audit(
        user.id,
        value.id ? "แก้ไขสินค้า" : "เพิ่มสินค้า",
        `${row.code} ${value.name}${value.isActive ? "" : " (ปิดใช้งาน)"}`,
        tx,
      );
      return row.id;
    });
    if (!id) return { ok: false, error: "ไม่พบสินค้านี้" };
    revalidatePath("/", "layout");
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

// ---------------------------------------------------------------------------------------------
// Photo
// ---------------------------------------------------------------------------------------------
export async function savePhotoAction(
  productId: string,
  form: FormData,
): Promise<Result> {
  const user = await allowedUser();
  if (!user) return NO_ACCESS;
  const file = form.get("photo");
  if (!z.uuid().safeParse(productId).success || !(file instanceof File)) {
    return { ok: false, error: "ไม่พบรูปที่ส่งมา" };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkImageUpload({
    size: file.size,
    declaredType: file.type,
    bytes,
  });
  if (!check.ok) return check;
  return changePhoto(user, productId, await savePhoto(bytes, check.type));
}

export async function removePhotoAction(productId: string): Promise<Result> {
  const user = await allowedUser();
  if (!user) return NO_ACCESS;
  if (!z.uuid().safeParse(productId).success) {
    return { ok: false, error: "ไม่พบสินค้านี้" };
  }
  return changePhoto(user, productId, null);
}

async function changePhoto(
  user: CurrentUser,
  productId: string,
  name: string | null,
): Promise<Result> {
  const product = await getProduct(productId);
  if (!product) {
    if (name) await deletePhoto(name);
    return { ok: false, error: "ไม่พบสินค้านี้" };
  }
  await query("update products set image_file = $2 where id = $1", [
    productId,
    name,
  ]);
  await audit(
    user.id,
    name ? "เปลี่ยนรูปสินค้า" : "ลบรูปสินค้า",
    `${product.code} ${product.name}`,
  );
  if (product.imageFile) await deletePhoto(product.imageFile);
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------
// Many products from a file
// ---------------------------------------------------------------------------------------------
export type ImportPreview = {
  products: number;
  pieces: number;
  errors: ImportError[];
};

async function readImport(
  form: FormData,
): Promise<
  { ok: true; outcome: ImportOutcome } | { ok: false; error: string }
> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "กรุณาเลือกไฟล์" };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: "ไฟล์ใหญ่เกิน 5 MB" };
  }
  const outcome = await parseImportFile(
    file.name,
    new Uint8Array(await file.arrayBuffer()),
    await listCategories(),
  );

  // Codes and barcodes that are already in the system.
  const used = await query<{ value: string }>(
    `select code as value from products where code = any($1)
     union select barcode from products where barcode = any($1)`,
    [
      outcome.rows.flatMap((row) =>
        [row.code, row.barcode].filter((value) => Boolean(value)),
      ),
    ],
  );
  const taken = new Set(used.map((row) => row.value));
  for (const row of outcome.rows) {
    for (const value of [row.code, row.barcode]) {
      if (value && taken.has(value)) {
        outcome.errors.push({
          row: row.row,
          message: `${value} มีอยู่ในระบบแล้ว`,
        });
      }
    }
  }
  outcome.errors.sort((a, b) => a.row - b.row);
  return { ok: true, outcome };
}

const countProducts = ({ rows }: ImportOutcome) =>
  new Set(rows.map((row) => row.code || `row ${row.row}`)).size;

export async function previewImportAction(
  form: FormData,
): Promise<Result<{ preview: ImportPreview }>> {
  if (!(await allowedUser({ admin: true }))) return NO_ACCESS;
  const read = await readImport(form);
  if (!read.ok) return read;
  return {
    ok: true,
    preview: {
      products: countProducts(read.outcome),
      pieces: read.outcome.rows.reduce((sum, row) => sum + row.qty, 0),
      errors: read.outcome.errors.slice(0, 200),
    },
  };
}

export async function commitImportAction(
  form: FormData,
): Promise<Result<{ products: number; docNo: string | null }>> {
  const user = await allowedUser({ admin: true });
  if (!user) return NO_ACCESS;
  const read = await readImport(form);
  if (!read.ok) return read;
  const { rows, errors } = read.outcome;
  if (errors.length > 0 || rows.length === 0) {
    return { ok: false, error: "ไฟล์ยังมีแถวที่ผิด กรุณาแก้ไฟล์แล้วตรวจใหม่" };
  }
  try {
    const docNo = await transaction(async (tx) => {
      const ids = new Map<string, string>();
      const opening: object[] = [];
      for (const row of rows) {
        const key = row.code || `row ${row.row}`;
        let id = ids.get(key);
        if (!id) {
          const [created] = await tx<{ id: string }>(
            `insert into products (category_id, code, name, barcode, pieces_per_pack, pieces_per_carton,
                                   tracks_expiry, low_stock_at, note)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
            [
              row.categoryId,
              row.code,
              row.name,
              row.barcode,
              row.piecesPerPack,
              row.piecesPerCarton,
              row.tracksExpiry,
              row.lowStockAt,
              row.note,
            ],
          );
          id = (created as { id: string }).id;
          ids.set(key, id);
        }
        if (row.qty > 0) {
          opening.push({
            product_id: id,
            unit: "piece",
            qty: row.qty,
            expiry: row.expiry,
          });
        }
      }
      await audit(
        user.id,
        "นำเข้าสินค้าจากไฟล์",
        `เพิ่ม ${ids.size} สินค้า`,
        tx,
      );
      if (opening.length === 0) return null;
      const [document] = await tx<{ doc_no: string }>(
        "select post_stock($1, 'in', 'ยอดเริ่มต้น', 'นำเข้าจากไฟล์', $2, $3) as doc_no",
        [user.id, JSON.stringify(opening), randomUUID()],
      );
      return document?.doc_no ?? null;
    });
    revalidatePath("/", "layout");
    return { ok: true, products: countProducts(read.outcome), docNo };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
