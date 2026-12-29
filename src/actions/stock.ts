"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { allowedUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { errorMessage, type Result } from "@/lib/errors";
import { pickByCode, pickProducts, type PickedProduct } from "@/lib/queries";
import { cleanScan } from "@/lib/scan";

const NO_ACCESS = {
  ok: false,
  error: "หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่",
} as const;

const day = z.iso.date();
const note = z.string().trim().max(500);
const party = z.string().trim().max(200);

const moveSchema = z.object({
  kind: z.enum(["in", "out"]),
  party,
  note,
  key: z.uuid(),
  lines: z
    .array(
      z.object({
        product_id: z.uuid(),
        unit: z.enum(["piece", "pack", "carton"]),
        qty: z.number().int().min(1).max(10_000_000),
        expiry: day.nullable(),
      }),
    )
    .min(1)
    .max(200),
});

const adjustSchema = z.object({
  note: note.min(1, "กรุณาใส่เหตุผลที่ปรับยอด"),
  key: z.uuid(),
  lines: z
    .array(
      z.object({
        product_id: z.uuid(),
        expiry: day.nullable(),
        expected: z.number().int().min(0),
        counted: z.number().int().min(0).max(10_000_000),
      }),
    )
    .min(1)
    .max(200),
});

async function post(
  userId: string,
  kind: string,
  value: { party?: string; note: string; key: string; lines: object[] },
): Promise<Result<{ docNo: string }>> {
  try {
    const [row] = await query<{ doc_no: string }>(
      "select post_stock($1, $2, $3, $4, $5, $6) as doc_no",
      [
        userId,
        kind,
        value.party ?? null,
        value.note,
        JSON.stringify(value.lines),
        value.key,
      ],
    );
    revalidatePath("/", "layout");
    return { ok: true, docNo: row?.doc_no ?? "" };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function moveStockAction(
  input: z.input<typeof moveSchema>,
): Promise<Result<{ docNo: string }>> {
  const user = await allowedUser();
  if (!user) return NO_ACCESS;
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "กรุณาตรวจจำนวนและวันหมดอายุให้ครบทุกแถว" };
  }
  return post(user.id, parsed.data.kind, parsed.data);
}

export async function adjustStockAction(
  input: z.input<typeof adjustSchema>,
): Promise<Result<{ docNo: string }>> {
  const user = await allowedUser({ admin: true });
  if (!user) return NO_ACCESS;
  const parsed = adjustSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "กรุณาใส่จำนวนที่นับได้และเหตุผล" };
  }
  return post(user.id, "adjust", parsed.data);
}

export async function searchProductsAction(
  q: string,
  categoryId: number | null,
): Promise<PickedProduct[]> {
  if (!(await allowedUser())) return [];
  const input = z
    .object({
      q: z.string().trim().max(100),
      categoryId: z.number().int().min(1).max(1000).nullable(),
    })
    .safeParse({ q, categoryId });
  if (!input.success) return [];
  return pickProducts(input.data.q, input.data.categoryId, 30);
}

export async function findByCodeAction(
  code: string,
): Promise<PickedProduct | null> {
  if (!(await allowedUser()) || typeof code !== "string") return null;
  const clean = cleanScan(code).slice(0, 100);
  return clean ? pickByCode(clean) : null;
}
